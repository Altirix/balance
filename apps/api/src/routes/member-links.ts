import { eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { MEMBER_LINKED_CODE } from '@balance/schema';
import { readSessionHash, sessionInvalid } from '../auth/account-auth';
import {
  groupDeleted,
  groupAuth,
  pinRequired,
  unauthorized,
  type GroupAuthEnv,
} from '../auth/group-auth';
import {
  deleteLink,
  findSession,
  groupLinkView,
  insertLink,
  MemberLinkedError,
} from '../db/accounts';
import type { Database, Transaction } from '../db/client';
import {
  assertCredentials,
  CredentialsChangedError,
  GrantRevokedError,
  GroupDeletedError,
  utcDate,
  type RequestCredentials,
} from '../db/group-security';
import { notifyGroupChanged } from '../db/head-notify';
import { groups } from '../db/schema/index';
import { refuseInDemo } from '../demo/refuse';
import { errorBody } from '../http/errors';
import type { RateLimits } from '../security/rate-limit';
import type { GroupStateLoader } from '../sync/state-loader';

/** Wire shape of `MemberLinksResponse` without ID brands. */
interface MemberLinksJson {
  member_links: { member_id: string; linked_on: string }[];
  acting_member_id: string | null;
}

/** The link fields of `GET /groups/:id` and of the link routes (D51). */
export async function linkFields(
  db: Pick<Database, 'select'>,
  groupId: string,
  sessionHash: Uint8Array | null,
): Promise<MemberLinksJson> {
  const accountId = sessionHash === null ? null : await findSession(db, sessionHash);
  const view = await groupLinkView(db, groupId, accountId);
  return {
    member_links: view.links.map((l) => ({ member_id: l.memberId, linked_on: l.linkedOn })),
    acting_member_id: view.actingMemberId,
  };
}

const LINK_PATH = '/groups/:id/members/:memberId/link';
const UNLINK_PATH = '/groups/:id/members/:memberId/unlink';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The member is not a member of the group, or (unlink) not linked to this account. */
class UnknownMemberError extends Error {}

/**
 * Locks the group row, checks the credentials of the request again (PIN review, R2), and runs
 * `work` with the current group state.
 */
async function underGroupLock<T>(
  db: Database,
  loader: GroupStateLoader,
  groupId: string,
  credentials: RequestCredentials,
  work: (tx: Transaction, members: ReadonlySet<string>) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        tokenHash: groups.tokenHash,
        pinHash: groups.pinHash,
        deletedAt: groups.deletedAt,
        headSeq: groups.headSeq,
      })
      .from(groups)
      .where(eq(groups.id, groupId))
      .for('update');
    if (row === undefined) throw new GroupDeletedError();
    await assertCredentials(tx, groupId, row, credentials);
    const loaded = await loader.load(tx, groupId, row.headSeq);
    return work(tx, new Set(Object.keys(loaded.state.members)));
  });
}

function storeError(c: Context, err: unknown): Response {
  if (err instanceof CredentialsChangedError) return unauthorized(c);
  if (err instanceof GroupDeletedError) return groupDeleted(c);
  if (err instanceof GrantRevokedError) return pinRequired(c);
  if (err instanceof MemberLinkedError) {
    return c.json(
      errorBody(MEMBER_LINKED_CODE, 'This member, or your account, is linked already.'),
      409,
    );
  }
  if (err instanceof UnknownMemberError) {
    return c.json(errorBody('not_found', 'No such linked member.'), 404);
  }
  throw err;
}

/**
 * Member link routes (D51), behind `groupAuth`. Both need the account session of the device.
 *
 * | Route | Effect |
 * |---|---|
 * | `POST /groups/:id/members/:memberId/link` | links the member to the account of the request |
 * | `POST /groups/:id/members/:memberId/unlink` | unlinks it, only from its own account |
 *
 * Any account may link a member that no account holds yet: the group sees the link on the member,
 * and the member reset (D51) undoes a wrong one. The demo group refuses links (D36).
 */
export function memberLinkRoutes(
  db: Database,
  loader: GroupStateLoader,
  limits: Pick<RateLimits, 'chargeAuthFailure' | 'push'>,
  options: { now?: () => Date } = {},
): Hono<GroupAuthEnv> {
  const routes = new Hono<GroupAuthEnv>();
  const auth = groupAuth(db, limits);

  async function accountOf(c: Context<GroupAuthEnv>): Promise<string | null> {
    const hash = readSessionHash(c);
    return hash === null ? null : findSession(db, hash);
  }

  routes.post(LINK_PATH, auth, refuseInDemo(), limits.push, async (c) => {
    const group = c.get('group');
    const memberId = c.req.param('memberId');
    if (c.req.param('id') !== group.id) return unauthorized(c);
    const accountId = await accountOf(c);
    if (accountId === null) return sessionInvalid(c);
    const { tokenHash, grantHash, accountSessionHash } = c.get('credentials');
    try {
      await underGroupLock(db, loader, group.id, { tokenHash, grantHash }, async (tx, members) => {
        if (!UUID.test(memberId) || !members.has(memberId)) throw new UnknownMemberError();
        await insertLink(tx, {
          groupId: group.id,
          memberId,
          accountId,
          date: utcDate(options.now?.() ?? new Date()),
        });
        // Open streams ask their devices to look again.
        await notifyGroupChanged(tx, group.id);
      });
    } catch (err) {
      return storeError(c, err);
    }
    return c.json(await linkFields(db, group.id, accountSessionHash));
  });

  routes.post(UNLINK_PATH, auth, limits.push, async (c) => {
    const group = c.get('group');
    const memberId = c.req.param('memberId');
    if (c.req.param('id') !== group.id) return unauthorized(c);
    const accountId = await accountOf(c);
    if (accountId === null) return sessionInvalid(c);
    const { tokenHash, grantHash, accountSessionHash } = c.get('credentials');
    try {
      await underGroupLock(db, loader, group.id, { tokenHash, grantHash }, async (tx) => {
        if (!UUID.test(memberId)) throw new UnknownMemberError();
        if (!(await deleteLink(tx, { groupId: group.id, memberId, accountId }))) {
          throw new UnknownMemberError();
        }
        await notifyGroupChanged(tx, group.id);
      });
    } catch (err) {
      return storeError(c, err);
    }
    return c.json(await linkFields(db, group.id, accountSessionHash));
  });

  return routes;
}
