import type { Context } from 'hono';
import { MEMBER_LINKED_CODE, PIN_CHANGED_CODE, TOKEN_IN_USE_CODE } from '@balance/schema';
import { accountRequired } from '../auth/account-auth';
import { groupDeleted, pinRequired, unauthorized } from '../auth/group-auth';
import {
  CommitWorkRefusedError,
  GroupNotFoundError,
  ReceiptWorkRefusedError,
} from '../db/event-store';
import {
  CredentialsChangedError,
  GrantRevokedError,
  GroupDeletedError,
  PinChangedError,
  SecretInUseError,
} from '../db/group-security';
import { AccessRefusal, AccountRequiredError, type AccessReason } from '../db/member-access';
import { errorBody } from '../http/errors';
import { instanceFullResponse, InstanceFullError } from '../security/instance';
import { quotaResponse, QuotaExceededError } from '../security/quota';
import { tooManyRequests } from '../security/rate-limit';

/** Status, code and text of each refused member access action (D52). */
const ACCESS: Record<AccessReason, [403 | 404 | 409, string, string]> = {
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

type ErrorClass<E> = abstract new (...args: never[]) => E;
/** The fixed response of one error class, or null for any other error. */
type Refusal = (c: Context, err: unknown) => Response | null;

const refusal =
  <E extends Error>(type: ErrorClass<E>, answer: (c: Context, err: E) => Response): Refusal =>
  (c, err) =>
    err instanceof type ? answer(c, err) : null;

/**
 * Errors that a store or service throws on purpose, and the fixed response of each. `app.onError`
 * answers with them, so a route only catches an error it answers differently.
 */
const REFUSALS: readonly Refusal[] = [
  // The link was rotated after auth: the token no longer opens the group.
  refusal(CredentialsChangedError, unauthorized),
  // The group was deleted after auth (D27, O3): only a purge removes a group row.
  refusal(GroupDeletedError, groupDeleted),
  refusal(GroupNotFoundError, groupDeleted),
  // A PIN change after auth revoked the grant of the request.
  refusal(GrantRevokedError, pinRequired),
  refusal(PinChangedError, (c) =>
    c.json(errorBody(PIN_CHANGED_CODE, 'The PIN changed. Try again.'), 409),
  ),
  refusal(SecretInUseError, (c) =>
    c.json(errorBody(TOKEN_IN_USE_CODE, 'Make a new secret and try again.'), 409),
  ),
  refusal(QuotaExceededError, quotaResponse),
  refusal(InstanceFullError, instanceFullResponse),
  refusal(CommitWorkRefusedError, (c, err) => tooManyRequests(c, err.retryAfterSeconds)),
  refusal(ReceiptWorkRefusedError, (c, err) => tooManyRequests(c, err.retryAfterSeconds)),
  // The push writes as a member linked to an account, without its session (D52).
  refusal(AccountRequiredError, accountRequired),
  refusal(AccessRefusal, (c, err) => {
    const [status, code, text] = ACCESS[err.reason];
    return c.json(errorBody(code, text), status);
  }),
];

/** The fixed response of a known refusal, or null. */
export function refusalResponse(c: Context, err: unknown): Response | null {
  for (const refuse of REFUSALS) {
    const response = refuse(c, err);
    if (response !== null) return response;
  }
  return null;
}
