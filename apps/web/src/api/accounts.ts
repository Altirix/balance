import {
  AccountResponse,
  DEVICE_CODE_WAITING,
  DeviceCodeInfo,
  MemberLinksResponse,
  PasskeyOptionsResponse,
  SecurityLogResponse,
} from '@balance/schema';
import { ApiError, errorCode, send, type GroupAuth } from './client';

/**
 * Account calls (D52). The account session goes in `X-Account-Session` on every call once this
 * device holds one (`setAccountSession` in ./client). Bodies hold sessions and codes that this
 * device made: they are never logged.
 */

async function call<T>(
  path: string,
  parse: (json: unknown) => T | null,
  options: { method?: 'GET' | 'POST'; body?: unknown; token?: GroupAuth } = {},
): Promise<T> {
  const { status, ok, json } = await send(path, {
    method: options.method ?? 'POST',
    ...(options.body === undefined ? {} : { body: options.body }),
    ...(options.token === undefined ? {} : { token: options.token }),
  });
  if (!ok) throw new ApiError('http', status, errorCode(json));
  const parsed = parse(json);
  if (parsed === null) throw new ApiError('response', status, 'invalid_response');
  return parsed;
}

const account = (json: unknown) => AccountResponse.safeParse(json).data ?? null;
const passkeyOptions = (json: unknown) => PasskeyOptionsResponse.safeParse(json).data ?? null;
const links = (json: unknown) => MemberLinksResponse.safeParse(json).data ?? null;
const anyObject = (json: unknown) =>
  typeof json === 'object' && json !== null ? (json as Record<string, unknown>) : null;

/** Passkey options for a new account. `name` is what the device's passkey list shows. */
export const createOptions = (name: string) =>
  call('/accounts/options/create', passkeyOptions, { body: { name } });

/** Makes the account with its first passkey. `session` and `recoveryCode` were made here. */
export const createAccountCall = (input: {
  challengeId: string;
  answer: unknown;
  label: string;
  session: string;
  recoveryCode: string;
}) =>
  call('/accounts', account, {
    body: {
      challenge_id: input.challengeId,
      answer: input.answer,
      label: input.label,
      session: input.session,
      recovery_code: input.recoveryCode,
    },
  });

/** Passkey options to sign in. */
export const signInOptions = () => call('/accounts/options/sign-in', passkeyOptions, { body: {} });

/** Signs this device in with a passkey answer. */
export const signInCall = (input: { challengeId: string; answer: unknown; session: string }) =>
  call('/accounts/sign-in', account, {
    body: { challenge_id: input.challengeId, answer: input.answer, session: input.session },
  });

/** Signs this device in with the recovery code, which is replaced by `next`. */
export const recoverCall = (input: { code: string; next: string; session: string }) =>
  call('/accounts/recover', account, {
    body: { recovery_code: input.code, new_recovery_code: input.next, session: input.session },
  });

/** Signs this device in with a pairing code from a signed-in device. */
export const claimPairCall = (input: { code: string; session: string }) =>
  call('/accounts/pair', account, { body: input });

/** A new device offers its device code for 5 minutes. `secret` stays on this device. */
export const startDeviceCodeCall = (input: { code: string; secret: string; label: string }) =>
  call('/accounts/device-code', anyObject, { body: input });

/** Asks whether the code was approved: the account once it was, else `waiting`. */
export const claimDeviceCodeCall = (input: { code: string; secret: string; session: string }) =>
  call<AccountResponse | typeof DEVICE_CODE_WAITING>(
    '/accounts/device-code/claim',
    (json) =>
      anyObject(json)?.status === DEVICE_CODE_WAITING ? DEVICE_CODE_WAITING : account(json),
    { body: input },
  );

/** What a waiting device code's device calls itself. */
export const peekDeviceCodeCall = (code: string) =>
  call('/accounts/me/device-code/peek', (json) => DeviceCodeInfo.safeParse(json).data ?? null, {
    body: { code },
  });

/** Signs the device of a device code in to this account. */
export const approveDeviceCodeCall = (code: string) =>
  call('/accounts/me/device-code/approve', anyObject, { body: { code } });

/** The account of this device's session. */
export const meCall = () => call('/accounts/me', account, { method: 'GET' });

/** Passkey options for one more passkey of the signed-in account. */
export const addPasskeyOptions = () =>
  call('/accounts/me/options/passkey', passkeyOptions, { body: {} });

/** Adds the passkey. */
export const addPasskeyCall = (input: { challengeId: string; answer: unknown; label: string }) =>
  call('/accounts/me/passkeys', account, {
    body: { challenge_id: input.challengeId, answer: input.answer, label: input.label },
  });

/** Removes one passkey. Never the last one (409 `last_passkey`). */
export const removePasskeyCall = (id: number) =>
  call(`/accounts/me/passkeys/${id}/remove`, account, { body: {} });

/** Replaces the recovery code with one made here. */
export const newRecoveryCall = (code: string) =>
  call('/accounts/me/recovery', account, { body: { recovery_code: code } });

/** Offers a pairing code made here, for 5 minutes. */
export const startPairCall = (code: string) =>
  call('/accounts/me/pair', anyObject, { body: { code } });

/** Ends this device's session. */
export const signOutCall = () => call('/accounts/me/sign-out', anyObject, { body: {} });

/** Deletes the account. Its members stay in their groups, unlinked. */
export const deleteAccountCall = () => call('/accounts/me/delete', anyObject, { body: {} });

/** The member actions of a group (D52). */
export type MemberAction =
  | 'link'
  | 'unlink'
  | 'claim-link'
  | 'admin'
  | 'admin/leave'
  | 'reset'
  | 'reset/vote'
  | 'reset/cancel';

/** One member action. Returns the links of the group after it. */
export const memberActionCall = (
  groupId: string,
  auth: GroupAuth,
  memberId: string,
  action: MemberAction,
  body: Record<string, unknown> = {},
) =>
  call(
    `/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(memberId)}/${action}`,
    links,
    { token: auth, body },
  );

/** The security log of a group, newest first. */
export const securityLogCall = (groupId: string, auth: GroupAuth) =>
  call(
    `/groups/${encodeURIComponent(groupId)}/security-log`,
    (json) => SecurityLogResponse.safeParse(json).data ?? null,
    { method: 'GET', token: auth },
  );
