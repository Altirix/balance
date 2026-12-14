import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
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
import { findSession } from '../db/accounts';
import type { Database, Transaction } from '../db/client';
import {
  AccessRefusal,
  actingMember,
  addAdmin,
  adminsOf,
  assertAdmin,
  cancelReset,
  deleteLink,
  dropReset,
  hashClaimCode,
  insertLink,
  leaveAdmin,
  linksOfGroup,
  logSecurity,
  readSecurityLog,
  resetsOfGroup,
  settleAdmins,
  startReset,
  takeClaim,
  putClaim,
  voteReset,
  type AccessReason,
  type SecurityLogKind,
} from '../db/member-access';
import {
  assertCredentials,
  CredentialsChangedError,
  GrantRevokedError,
  GroupDeletedError,
} from '../db/group-security';
import { notifyGroupChanged } from '../db/head-notify';
import { groups } from '../db/schema/index';
import { refuseInDemo } from '../demo/refuse';
import { errorBody } from '../http/errors';
import { utcDate } from '../local-date';
import type { RateLimits } from '../security/rate-limit';
import type { GroupStateLoader } from '../sync/state-loader';

/** The link fields of `GET /groups/:id` and of every link route (D52). */
export async function linkFields(
  db: Pick<Database, 'select'>,
  groupId: string,
  sessionHash: Uint8Array | null,
) {
  const accountId = sessionHash === null ? null : await findSession(db, sessionHash);
  const links = await linksOfGroup(db, groupId);
  const linked = links.length > 0;
  const resets = linked ? await resetsOfGroup(db, groupId) : new Map();
  return {
    member_links: links.map((l) => ({
      member_id: l.memberId,
      linked_on: l.linkedOn,
      reset: resets.get(l.memberId) ?? null,
    })),
    acting_member_id: actingMember(links, accountId),
    admins: linked ? await adminsOf(db, groupId) : [],
  };
}

/** Status, code and text of each refused action. */
const REFUSALS: Record<AccessReason, [403 | 404 | 409, string, string]> = {
  unknown: [404, 'not_found', 'No such linked member.'],
  member_linked: [409, MEMBER_LINKED_CODE, 'This member, or your account, is linked already.'],
  not_linked: [404, 'not_found', 'This member is not linked to an account.'],
  exists: [409, 'reset_exists', 'A reset of this member is in progress.'],
  none: [404, 'not_found', 'No reset of this member is in progress.'],
  not_voter: [403, 'not_voter', 'Only another linked member, signed in, can vote.'],
  not_owner: [403, 'not_owner', 'Only the owner of this member can do this.'],
  voted: [409, 'voted', 'You voted already.'],
  not_admin: [403, 'not_admin', 'Only an admin of the group can do this.'],
  claim_needed: [403, 'claim_needed', 'This group needs a claim link from an admin.'],
  last_admin: [409, 'last_admin', 'Make another member an admin first.'],
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Body of `link`: the claim code of a claim link, needed once the group has an admin. */
const LinkBody = z.strictObject({ claim_code: z.optional(GroupToken) });
/** Body of `claim-link`: the code the admin's device made. */
const ClaimLinkBody = z.strictObject({ code: GroupToken });

/** What a member action sees, under the group row lock. */
interface ActionInput {
  tx: Transaction;
  groupId: string;
  memberId: string;
  members: ReadonlySet<string>;
  accountId: string | null;
  /** The member this request's account is linked to, or null. */
  acting: string | null;
  now: Date;
  date: string;
  body: unknown;
}

/**
 * The member actions (D52), as `POST /groups/:id/members/:memberId/<path>`. Each needs a signed-in
 * account unless `anyone`, does its work, and goes in the security log as `log` with the member
 * `run` returns as actor. The first member linked in a group becomes its admin.
 */
const ACTIONS: Record<
  string,
  { log: SecurityLogKind; anyone?: true; run: (a: ActionInput) => Promise<string | null> }
> = {
  // Links a free member. Once the group has an admin, only with a claim code.
  link: {
    log: 'linked',
    async run({ tx, groupId, memberId, members, accountId, now, date, body }) {
      if (!members.has(memberId) || accountId === null) throw new AccessRefusal('unknown');
      if ((await adminsOf(tx, groupId)).length > 0) {
        const code = LinkBody.safeParse(body).data?.claim_code;
        const claim = { groupId, memberId, now, codeHash: hashClaimCode(code ?? '') };
        if (code === undefined || !(await takeClaim(tx, claim))) {
          throw new AccessRefusal('claim_needed');
        }
      }
      await insertLink(tx, { groupId, memberId, accountId, date });
      return memberId;
    },
  },
  // The owner unlinks their member.
  unlink: {
    log: 'unlinked',
    async run({ tx, groupId, memberId, accountId }) {
      if (!(await deleteLink(tx, { groupId, memberId, accountId }))) {
        throw new AccessRefusal('unknown');
      }
      await dropReset(tx, groupId, memberId);
      return memberId;
    },
  },
  // An admin makes a one-use claim link for a free member, good for 7 days.
  'claim-link': {
    log: 'claim_link',
    async run({ tx, groupId, memberId, members, acting, now, body }) {
      const admin = await assertAdmin(tx, groupId, acting);
      const parsed = ClaimLinkBody.safeParse(body);
      if (!parsed.success || !members.has(memberId)) throw new AccessRefusal('unknown');
      await putClaim(tx, { groupId, memberId, now, codeHash: hashClaimCode(parsed.data.code) });
      return admin;
    },
  },
  // An admin makes another linked member an admin.
  admin: {
    log: 'admin_added',
    async run({ tx, groupId, memberId, acting, date }) {
      const admin = await assertAdmin(tx, groupId, acting);
      await addAdmin(tx, groupId, memberId, date);
      return admin;
    },
  },
  // An admin steps down, when another admin stays.
  'admin/leave': {
    log: 'admin_left',
    async run({ tx, groupId, memberId, acting }) {
      if (acting !== memberId) throw new AccessRefusal('not_owner');
      await leaveAdmin(tx, groupId, memberId);
      return memberId;
    },
  },
  reset: {
    log: 'reset_started',
    anyone: true,
    run: (a) => startReset(a.tx, a).then(() => a.acting),
  },
  'reset/vote': { log: 'reset_voted', run: (a) => voteReset(a.tx, a).then(() => a.acting) },
  'reset/cancel': { log: 'reset_cancelled', run: (a) => cancelReset(a.tx, a).then(() => a.acting) },
};

/**
 * Member link, claim, admin, and reset routes (D52), behind `groupAuth`, plus
 * `GET /groups/:id/security-log` (newest entries first) for every link holder. The demo group
 * refuses every action (D36).
 */
export function memberLinkRoutes(
  db: Database,
  loader: GroupStateLoader,
  limits: Pick<RateLimits, 'chargeAuthFailure' | 'push' | 'pull'>,
  options: { now?: () => Date } = {},
): Hono<GroupAuthEnv> {
  const routes = new Hono<GroupAuthEnv>();
  const auth = groupAuth(db, limits);

  for (const [path, action] of Object.entries(ACTIONS)) {
    const route = `/groups/:id/members/:memberId/${path}`;
    routes.post(route, auth, refuseInDemo(), limits.push, async (c) => {
      const group = c.get('group');
      const memberId = c.req.param('memberId') ?? '';
      if (c.req.param('id') !== group.id) return unauthorized(c);
      if (!UUID.test(memberId)) return c.json(errorBody('not_found', 'No such member.'), 404);
      const sessionHash = readSessionHash(c);
      const accountId = sessionHash === null ? null : await findSession(db, sessionHash);
      if (action.anyone !== true && accountId === null) return sessionInvalid(c);
      const body: unknown = await c.req.json().catch(() => ({}));
      const { tokenHash, grantHash, accountSessionHash } = c.get('credentials');
      const now = options.now?.() ?? new Date();
      const date = utcDate(now);
      try {
        await db.transaction(async (tx) => {
          const [row] = await tx
            .select({
              tokenHash: groups.tokenHash,
              pinHash: groups.pinHash,
              deletedAt: groups.deletedAt,
              headSeq: groups.headSeq,
            })
            .from(groups)
            .where(eq(groups.id, group.id))
            .for('update');
          if (row === undefined) throw new GroupDeletedError();
          // The PIN or link may have changed since the auth check (PIN review, R2).
          await assertCredentials(tx, group.id, row, { tokenHash, grantHash });
          const { state } = await loader.load(tx, group.id, row.headSeq);
          const members = new Set(Object.keys(state.members));
          const acting = actingMember(await linksOfGroup(tx, group.id), accountId);
          const input = { tx, groupId: group.id, memberId, members, accountId, acting };
          const actor = await action.run({ ...input, now, date, body });
          await logSecurity(tx, { groupId: group.id, memberId, date, kind: action.log }, actor);
          await settleAdmins(tx, group.id, date);
          // Open streams ask their devices to look again.
          await notifyGroupChanged(tx, group.id);
        });
      } catch (err) {
        if (err instanceof AccessRefusal) {
          const [status, code, text] = REFUSALS[err.reason];
          return c.json(errorBody(code, text), status);
        }
        if (err instanceof CredentialsChangedError) return unauthorized(c);
        if (err instanceof GroupDeletedError) return groupDeleted(c);
        if (err instanceof GrantRevokedError) return pinRequired(c);
        throw err;
      }
      return c.json(await linkFields(db, group.id, accountSessionHash));
    });
  }

  routes.get('/groups/:id/security-log', auth, limits.pull, async (c) => {
    const group = c.get('group');
    if (c.req.param('id') !== group.id) return unauthorized(c);
    return c.json({ entries: await readSecurityLog(db, group.id) });
  });

  return routes;
}
