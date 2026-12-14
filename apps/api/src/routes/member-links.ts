import { eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod/mini';
import { GroupToken, MEMBER_LINKED_CODE } from '@balance/schema';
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
  addAdmin,
  AdminError,
  adminsOf,
  assertAdmin,
  hashClaimCode,
  leaveAdmin,
  logSecurity,
  putClaim,
  readSecurityLog,
  settleAdmins,
  takeClaim,
  type SecurityLogKind,
} from '../db/group-admins';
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
  type RequestCredentials,
} from '../db/group-security';
import { utcDate } from '../local-date';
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
  admins: string[];
}

/** The link fields of `GET /groups/:id` and of the link routes (D52). */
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
    admins: view.links.length === 0 ? [] : await adminsOf(db, groupId),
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

/** Status, code and text of each refused reset or admin action. */
const REFUSALS: Record<
  MemberResetError['reason'] | AdminError['reason'],
  [number, string, string]
> = {
  not_linked: [404, 'not_found', 'This member is not linked to an account.'],
  exists: [409, 'reset_exists', 'A reset of this member is in progress.'],
  none: [404, 'not_found', 'No reset of this member is in progress.'],
  not_voter: [403, 'not_voter', 'Only another linked member, signed in, can vote.'],
  not_owner: [403, 'not_owner', 'Only the owner of this member can do this.'],
  voted: [409, 'voted', 'You voted already.'],
  not_admin: [403, 'not_admin', 'Only an admin of the group can do this.'],
  linked: [409, MEMBER_LINKED_CODE, 'This member is linked already.'],
  claim_needed: [403, 'claim_needed', 'This group needs a claim link from an admin.'],
  last_admin: [409, 'last_admin', 'Make another member an admin first.'],
};

/** Body of the link route: the claim code of a claim link, when the group has an admin. */
const LinkBody = z.strictObject({ claim_code: z.optional(GroupToken) });
/** Body of the claim link route: the code the admin's device made. */
const ClaimLinkBody = z.strictObject({ code: GroupToken });

/** What a link route does under the group lock. `acting` is the member the account acts as. */
type LinkWork = (input: {
  tx: Transaction;
  groupId: string;
  memberId: string;
  members: ReadonlySet<string>;
  accountId: string | null;
  acting: string | null;
  now: Date;
  date: string;
  body: unknown;
}) => Promise<void>;

/**
 * Member link, claim, admin, and reset routes (D52), behind `groupAuth`. Every change goes in the
 * security log of the group.
 *
 * | Route | Session | Effect |
 * |---|---|---|
 * | `POST .../members/:memberId/link` | any account | links a free member; needs a claim code once the group has an admin |
 * | `POST .../members/:memberId/unlink` | the member's account | unlinks it |
 * | `POST .../members/:memberId/claim-link` | an admin | a one-use claim code for a free member, 7 days |
 * | `POST .../members/:memberId/admin` | an admin | makes another linked member an admin |
 * | `POST .../members/:memberId/admin/leave` | the member's account | steps down, when another admin stays |
 * | `POST .../members/:memberId/reset` | none needed | starts a reset |
 * | `POST .../members/:memberId/reset/vote` | another linked member's account | votes |
 * | `POST .../members/:memberId/reset/cancel` | the member's account | cancels the reset |
 * | `GET /groups/:id/security-log` | none needed | the newest entries of the security log |
 *
 * The first member linked in a group becomes its admin. The demo group refuses them all (D36).
 */
export function memberLinkRoutes(
  db: Database,
  loader: GroupStateLoader,
  limits: Pick<RateLimits, 'chargeAuthFailure' | 'push' | 'pull'>,
  options: { now?: () => Date } = {},
): Hono<GroupAuthEnv> {
  const routes = new Hono<GroupAuthEnv>();
  const auth = groupAuth(db, limits);

  function action(path: string, needsAccount: boolean, work: LinkWork): void {
    routes.post(`${MEMBER_PATH}${path}`, auth, refuseInDemo(), limits.push, async (c) => {
      const group = c.get('group');
      const memberId = c.req.param('memberId') ?? '';
      if (c.req.param('id') !== group.id) return unauthorized(c);
      if (!UUID.test(memberId)) return c.json(errorBody('not_found', 'No such member.'), 404);
      const sessionHash = readSessionHash(c);
      const accountId = sessionHash === null ? null : await findSession(db, sessionHash);
      if (needsAccount && accountId === null) return sessionInvalid(c);
      const body: unknown = await c.req.json().catch(() => ({}));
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
            const input = { tx, groupId: group.id, memberId, members, accountId, acting };
            await work({ ...input, now, date: utcDate(now), body });
            // Open streams ask their devices to look again.
            await notifyGroupChanged(tx, group.id);
          },
        );
      } catch (err) {
        if (err instanceof MemberResetError || err instanceof AdminError) {
          const [status, code, text] = REFUSALS[err.reason];
          return c.json(errorBody(code, text), status as 403 | 404 | 409);
        }
        return storeError(c, err);
      }
      return c.json(await linkFields(db, group.id, accountSessionHash));
    });
  }

  const log = (
    tx: Transaction,
    groupId: string,
    date: string,
    kind: SecurityLogKind,
    memberId: string,
    actor: string | null,
  ) => logSecurity(tx, { groupId, date, kind, memberId, actor });

  action('/link', true, async ({ tx, groupId, memberId, members, accountId, now, date, body }) => {
    if (!members.has(memberId) || accountId === null) throw new UnknownMemberError();
    const parsed = LinkBody.safeParse(body);
    const code = parsed.success ? parsed.data.claim_code : undefined;
    if ((await adminsOf(tx, groupId)).length > 0) {
      const ok =
        code !== undefined &&
        (await takeClaim(tx, { groupId, memberId, codeHash: hashClaimCode(code), now }));
      if (!ok) throw new AdminError('claim_needed');
    }
    await insertLink(tx, { groupId, memberId, accountId, date });
    await log(tx, groupId, date, 'linked', memberId, memberId);
    await settleAdmins(tx, groupId, date);
  });

  action('/unlink', true, async ({ tx, groupId, memberId, accountId, date }) => {
    if (!(await deleteLink(tx, { groupId, memberId, accountId }))) throw new UnknownMemberError();
    await dropReset(tx, groupId, memberId);
    await log(tx, groupId, date, 'unlinked', memberId, memberId);
    await settleAdmins(tx, groupId, date);
  });

  action(
    '/claim-link',
    true,
    async ({ tx, groupId, memberId, members, acting, now, date, body }) => {
      const admin = await assertAdmin(tx, groupId, acting);
      const parsed = ClaimLinkBody.safeParse(body);
      if (!parsed.success || !members.has(memberId)) throw new UnknownMemberError();
      await putClaim(tx, { groupId, memberId, codeHash: hashClaimCode(parsed.data.code), now });
      await log(tx, groupId, date, 'claim_link', memberId, admin);
    },
  );

  action('/admin', true, async ({ tx, groupId, memberId, acting, date }) => {
    const admin = await assertAdmin(tx, groupId, acting);
    await addAdmin(tx, { groupId, memberId, date });
    await log(tx, groupId, date, 'admin_added', memberId, admin);
  });

  action('/admin/leave', true, async ({ tx, groupId, memberId, acting, date }) => {
    if (acting !== memberId) throw new MemberResetError('not_owner');
    await leaveAdmin(tx, { groupId, memberId });
    await log(tx, groupId, date, 'admin_left', memberId, memberId);
  });

  action('/reset', false, async ({ tx, groupId, memberId, acting, now, date }) => {
    await startReset(tx, { groupId, memberId, starter: acting, now, date });
    await log(tx, groupId, date, 'reset_started', memberId, acting);
  });

  action('/reset/vote', true, async ({ tx, groupId, memberId, acting, now, date }) => {
    await voteReset(tx, { groupId, memberId, voter: acting, now });
    await log(tx, groupId, date, 'reset_voted', memberId, acting);
  });

  action('/reset/cancel', true, async ({ tx, groupId, memberId, acting, date }) => {
    await cancelReset(tx, { groupId, memberId, actor: acting });
    await log(tx, groupId, date, 'reset_cancelled', memberId, acting);
  });

  routes.get('/groups/:id/security-log', auth, limits.pull, async (c) => {
    const group = c.get('group');
    if (c.req.param('id') !== group.id) return unauthorized(c);
    const entries = await readSecurityLog(db, group.id);
    return c.json({
      entries: entries.map((e) => ({
        on: e.on,
        kind: e.kind,
        member_id: e.memberId,
        actor_member_id: e.actorMemberId,
      })),
    });
  });

  return routes;
}
