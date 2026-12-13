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
  cancelReset,
  dropReset,
  MemberResetError,
  resetsOfGroup,
  startReset,
  voteReset,
} from '../db/member-resets';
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
  member_links: {
    member_id: string;
    linked_on: string;
    reset: {
      kind: 'vote' | 'timed';
      started_on: string;
      needed: number;
      voters: string[];
      due_at: string | null;
    } | null;
  }[];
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
  const resets = view.links.length === 0 ? new Map() : await resetsOfGroup(db, groupId);
  return {
    member_links: view.links.map((l) => {
      const r = resets.get(l.memberId);
      return {
        member_id: l.memberId,
        linked_on: l.linkedOn,
        reset:
          r === undefined
            ? null
            : {
                kind: r.kind,
                started_on: r.startedOn,
                needed: r.needed,
                voters: r.voters,
                due_at: r.dueAt === null ? null : r.dueAt.toISOString(),
              },
      };
    }),
    acting_member_id: view.actingMemberId,
  };
}

const MEMBER_PATH = '/groups/:id/members/:memberId';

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

/** Status and text of each refusal of a reset action. */
const RESET_REFUSALS: Record<MemberResetError['reason'], [number, string, string]> = {
  not_linked: [404, 'not_found', 'This member is not linked to an account.'],
  exists: [409, 'reset_exists', 'A reset of this member is in progress.'],
  none: [404, 'not_found', 'No reset of this member is in progress.'],
  not_voter: [403, 'not_voter', 'Only another linked member, signed in, can vote.'],
  not_owner: [403, 'not_owner', 'Only the owner of this member can cancel the reset.'],
  voted: [409, 'voted', 'You voted already.'],
};

/** What a link route does under the group lock. `acting` is the member the account acts as. */
type LinkWork = (input: {
  tx: Transaction;
  groupId: string;
  memberId: string;
  members: ReadonlySet<string>;
  accountId: string | null;
  acting: string | null;
  now: Date;
}) => Promise<void>;

/**
 * Member link and reset routes (D51), behind `groupAuth`.
 *
 * | Route | Session | Effect |
 * |---|---|---|
 * | `POST /groups/:id/members/:memberId/link` | any account | links a free member to the account |
 * | `POST /groups/:id/members/:memberId/unlink` | the member's account | unlinks it |
 * | `POST /groups/:id/members/:memberId/reset` | none needed | starts a reset |
 * | `POST /groups/:id/members/:memberId/reset/vote` | another linked member's account | votes |
 * | `POST /groups/:id/members/:memberId/reset/cancel` | the member's account | cancels the reset |
 *
 * Any account may link a member that no account holds yet: the group sees the link on the member,
 * and a reset undoes a wrong one. The demo group refuses links and resets (D36).
 */
export function memberLinkRoutes(
  db: Database,
  loader: GroupStateLoader,
  limits: Pick<RateLimits, 'chargeAuthFailure' | 'push'>,
  options: { now?: () => Date } = {},
): Hono<GroupAuthEnv> {
  const routes = new Hono<GroupAuthEnv>();
  const auth = groupAuth(db, limits);

  function action(path: string, needsAccount: boolean, work: LinkWork): void {
    routes.post(path, auth, refuseInDemo(), limits.push, async (c) => {
      const group = c.get('group');
      const memberId = c.req.param('memberId') ?? '';
      if (c.req.param('id') !== group.id) return unauthorized(c);
      if (!UUID.test(memberId)) return c.json(errorBody('not_found', 'No such member.'), 404);
      const sessionHash = readSessionHash(c);
      const accountId = sessionHash === null ? null : await findSession(db, sessionHash);
      if (needsAccount && accountId === null) return sessionInvalid(c);
      const { tokenHash, grantHash, accountSessionHash } = c.get('credentials');
      const now = options.now?.() ?? new Date();
      try {
        await underGroupLock(
          db,
          loader,
          group.id,
          { tokenHash, grantHash },
          async (tx, members) => {
            const view = await groupLinkView(tx, group.id, accountId);
            const acting = view.actingMemberId;
            await work({ tx, groupId: group.id, memberId, members, accountId, acting, now });
            // Open streams ask their devices to look again.
            await notifyGroupChanged(tx, group.id);
          },
        );
      } catch (err) {
        if (err instanceof MemberResetError) {
          const [status, code, text] = RESET_REFUSALS[err.reason];
          return c.json(errorBody(code, text), status as 403 | 404 | 409);
        }
        return storeError(c, err);
      }
      return c.json(await linkFields(db, group.id, accountSessionHash));
    });
  }

  action(
    `${MEMBER_PATH}/link`,
    true,
    async ({ tx, groupId, memberId, members, accountId, now }) => {
      if (!members.has(memberId) || accountId === null) throw new UnknownMemberError();
      await insertLink(tx, { groupId, memberId, accountId, date: utcDate(now) });
    },
  );

  action(`${MEMBER_PATH}/unlink`, true, async ({ tx, groupId, memberId, accountId }) => {
    if (!(await deleteLink(tx, { groupId, memberId, accountId }))) throw new UnknownMemberError();
    await dropReset(tx, groupId, memberId);
  });

  action(`${MEMBER_PATH}/reset`, false, ({ tx, groupId, memberId, acting, now }) =>
    startReset(tx, { groupId, memberId, starter: acting, now, date: utcDate(now) }),
  );

  action(`${MEMBER_PATH}/reset/vote`, true, ({ tx, groupId, memberId, acting, now }) =>
    voteReset(tx, { groupId, memberId, voter: acting, now }),
  );

  action(`${MEMBER_PATH}/reset/cancel`, true, ({ tx, groupId, memberId, acting }) =>
    cancelReset(tx, { groupId, memberId, actor: acting }),
  );

  return routes;
}
