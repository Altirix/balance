import type { Context } from 'hono';
import {
  ACCOUNT_REQUIRED_CODE,
  CODE_INCORRECT_CODE,
  CONFIRMATION_MISMATCH_CODE,
  GROUP_DELETED_CODE,
  GROUP_NEEDED_CODE,
  LAST_PASSKEY_CODE,
  LAST_WAY_IN_CODE,
  MEMBER_LINKED_CODE,
  NO_SSO_CODE,
  PASSKEY_FAILED_CODE,
  PIN_CHANGED_CODE,
  PIN_REQUIRED_CODE,
  SESSION_INVALID_CODE,
  SSO_IN_USE_CODE,
  SSO_ONLY_CODE,
  SSO_UNAVAILABLE_CODE,
  TOKEN_IN_USE_CODE,
} from '@balance/schema';
import { AUTH_CHALLENGE_HEADER, AUTH_SCHEME } from '../constants';

export interface ErrorIssue {
  path: (string | number)[];
  message: string;
}

export interface ErrorBody {
  error: { code: string; message: string; issues?: ErrorIssue[] };
}

/** Never put request data or secrets in `message`. */
export function errorBody(code: string, message: string, issues?: ErrorIssue[]): ErrorBody {
  return issues === undefined ? { error: { code, message } } : { error: { code, message, issues } };
}

/** Also the 404 of a route that is switched off. */
export function routeNotFound(c: Context): Response {
  return c.json(errorBody('not_found', 'Route not found.'), 404);
}

export function tooManyRequests(c: Context, retryAfterSeconds: number): Response {
  c.header('Retry-After', String(Math.max(1, Math.ceil(retryAfterSeconds))));
  return c.json(errorBody('rate_limited', 'Too many requests. Try again later.'), 429);
}

type Status = 401 | 403 | 404 | 409 | 410 | 422 | 503;

const REFUSALS = {
  // One 401 for every group auth failure: it never says whether a group exists or why.
  unauthorized: [401, 'unauthorized', 'Missing or invalid group token.'],
  // Only a holder of the last token of a deleted group learns that it was deleted (D27, O3).
  group_deleted: [410, GROUP_DELETED_CODE, 'This group was deleted.'],
  group_not_found: [410, GROUP_DELETED_CODE, 'This group was deleted.'],
  pin_required: [403, PIN_REQUIRED_CODE, 'This group needs its PIN on this device.'],
  pin_changed: [409, PIN_CHANGED_CODE, 'The PIN changed. Try again.'],
  secret_in_use: [409, TOKEN_IN_USE_CODE, 'Make a new secret and try again.'],
  confirmation_mismatch: [422, CONFIRMATION_MISMATCH_CODE, 'The group name does not match.'],
  // F13: says only that something collided; IDs and tokens cannot be guessed.
  group_exists: [
    409,
    'group_exists',
    'This group could not be created. Make a new link and try again.',
  ],
  account_required: [
    403,
    ACCOUNT_REQUIRED_CODE,
    'Sign in to the account of this member on this device.',
  ],
  session_invalid: [401, SESSION_INVALID_CODE, 'Sign in again on this device.'],
  link_sso: [403, SSO_ONLY_CODE, 'Link SSO to this account first.'],
  // Member access (D52).
  unknown: [404, 'not_found', 'No such linked member.'],
  member_linked: [409, MEMBER_LINKED_CODE, 'This member, or your account, is linked already.'],
  not_linked: [404, 'not_found', 'This member is not linked to an account.'],
  reset_exists: [409, 'reset_exists', 'A reset of this member is in progress.'],
  no_reset: [404, 'not_found', 'No reset of this member is in progress.'],
  not_voter: [403, 'not_voter', 'Only another linked member, signed in, can vote.'],
  not_owner: [403, 'not_owner', 'Only the owner of this member can do this.'],
  voted: [409, 'voted', 'You voted already.'],
  not_admin: [403, 'not_admin', 'Only an admin of the group can do this.'],
  claim_needed: [403, 'claim_needed', 'This group needs a claim link from an admin.'],
  last_admin: [409, 'last_admin', 'Make another member an admin first.'],
  no_member: [422, 'unknown_member', 'No such member in this group.'],
  // Accounts (D52, D57).
  group_needed: [403, GROUP_NEEDED_CODE, 'Open a group of this server on this device first.'],
  no_account: [404, 'not_found', 'No such account.'],
  no_passkey: [404, 'not_found', 'No such passkey.'],
  passkey: [403, PASSKEY_FAILED_CODE, 'The passkey could not be checked.'],
  code: [403, CODE_INCORRECT_CODE, 'The code is not right, or it ran out.'],
  in_use: [409, TOKEN_IN_USE_CODE, 'Make a new code and try again.'],
  passkey_limit: [409, 'passkey_limit', 'This account has too many passkeys.'],
  last_passkey: [409, LAST_PASSKEY_CODE, 'An account keeps at least one passkey.'],
  sso_only: [403, SSO_ONLY_CODE, 'Sign in through SSO.'],
  last_way_in: [409, LAST_WAY_IN_CODE, 'An account keeps at least one way to sign in.'],
  sso_in_use: [409, SSO_IN_USE_CODE, 'This SSO account is linked to another account.'],
  sso_linked: [409, SSO_IN_USE_CODE, 'This account is linked to another SSO account.'],
  no_sso: [409, NO_SSO_CODE, 'This account has no SSO link.'],
  sso_unavailable: [503, SSO_UNAVAILABLE_CODE, 'The SSO provider cannot be reached.'],
} satisfies Record<string, [Status, string, string]>;

export type RefusalCode = keyof typeof REFUSALS | 'rate_limited';

/** `app.onError` answers it, so a route only catches a refusal it answers differently. */
export class Refusal extends Error {
  constructor(
    readonly code: RefusalCode,
    readonly retryAfterSeconds = 1,
  ) {
    super(`Refused: ${code}`);
    this.name = 'Refusal';
  }
}

export function refuse(code: RefusalCode): never {
  throw new Refusal(code);
}

export function refusalResponse(c: Context, code: RefusalCode, retryAfterSeconds = 1): Response {
  if (code === 'rate_limited') return tooManyRequests(c, retryAfterSeconds);
  if (code === 'unauthorized') c.header(AUTH_CHALLENGE_HEADER, AUTH_SCHEME);
  const [status, wire, text] = REFUSALS[code];
  return c.json(errorBody(wire, text), status);
}
