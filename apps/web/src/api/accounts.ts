import {
  AccountResponse,
  DEVICE_CODE_WAITING,
  DeviceCodeInfo,
  MemberLinksResponse,
  PasskeyOptionsResponse,
  SecurityLogResponse,
} from '@balance/schema';
import { call, groupPath, type GroupAuth } from './client';

/**
 * Account calls (D52). The account session goes in `X-Account-Session` on every call once this
 * device holds one (`setAccountSession` in ./client). Bodies hold sessions and codes that this
 * device made: they are never logged. Every call is a POST unless it says otherwise.
 */
const post = <T>(
  path: string,
  parse: (json: unknown) => T | null | undefined,
  body: unknown = {},
) => call(path, parse, { method: 'POST', body });

const account = (json: unknown) => AccountResponse.safeParse(json).data;
const passkeyOptions = (json: unknown) => PasskeyOptionsResponse.safeParse(json).data;
const links = (json: unknown) => MemberLinksResponse.safeParse(json).data;
const anyObject = (json: unknown) =>
  typeof json === 'object' && json !== null ? (json as Record<string, unknown>) : null;

/** Passkey options for a new account. `name` is what the device's passkey list shows. */
export const createOptions = (name: string) =>
  post('/accounts/options/create', passkeyOptions, { name });

/** Makes the account with its first passkey. `session` and `recoveryCode` were made here. */
export const createAccountCall = (input: {
  challengeId: string;
  answer: unknown;
  label: string;
  session: string;
  recoveryCode: string;
}) =>
  post('/accounts', account, {
    challenge_id: input.challengeId,
    answer: input.answer,
    label: input.label,
    session: input.session,
    recovery_code: input.recoveryCode,
  });

/** Passkey options to sign in. */
export const signInOptions = () => post('/accounts/options/sign-in', passkeyOptions);

/** Signs this device in with a passkey answer. */
export const signInCall = (input: { challengeId: string; answer: unknown; session: string }) =>
  post('/accounts/sign-in', account, {
    challenge_id: input.challengeId,
    answer: input.answer,
    session: input.session,
  });

/** Signs this device in with the recovery code, which is replaced by `next`. */
export const recoverCall = (input: { code: string; next: string; session: string }) =>
  post('/accounts/recover', account, {
    recovery_code: input.code,
    new_recovery_code: input.next,
    session: input.session,
  });

/** Signs this device in with a pairing code from a signed-in device. */
export const claimPairCall = (input: { code: string; session: string }) =>
  post('/accounts/pair', account, input);

/** A new device offers its device code for 5 minutes. `secret` stays on this device. */
export const startDeviceCodeCall = (input: { code: string; secret: string; label: string }) =>
  post('/accounts/device-code', anyObject, input);

/** Asks whether the code was approved: the account once it was, else `waiting`. */
export const claimDeviceCodeCall = (input: { code: string; secret: string; session: string }) =>
  post<AccountResponse | typeof DEVICE_CODE_WAITING>(
    '/accounts/device-code/claim',
    (json) =>
      anyObject(json)?.status === DEVICE_CODE_WAITING ? DEVICE_CODE_WAITING : account(json),
    input,
  );

/** What a waiting device code's device calls itself. */
export const peekDeviceCodeCall = (code: string) =>
  post('/accounts/me/device-code/peek', (json) => DeviceCodeInfo.safeParse(json).data, { code });

/** Signs the device of a device code in to this account. */
export const approveDeviceCodeCall = (code: string) =>
  post('/accounts/me/device-code/approve', anyObject, { code });

/** The account of this device's session. */
export const meCall = () => call('/accounts/me', account);

/** Passkey options for one more passkey of the signed-in account. */
export const addPasskeyOptions = () => post('/accounts/me/options/passkey', passkeyOptions);

/** Adds the passkey. */
export const addPasskeyCall = (input: { challengeId: string; answer: unknown; label: string }) =>
  post('/accounts/me/passkeys', account, {
    challenge_id: input.challengeId,
    answer: input.answer,
    label: input.label,
  });

/** Removes one passkey. Never the last one (409 `last_passkey`). */
export const removePasskeyCall = (id: number) =>
  post(`/accounts/me/passkeys/${id}/remove`, account);

/** Replaces the recovery code with one made here. */
export const newRecoveryCall = (code: string) =>
  post('/accounts/me/recovery', account, { recovery_code: code });

/** Offers a pairing code made here, for 5 minutes. */
export const startPairCall = (code: string) => post('/accounts/me/pair', anyObject, { code });

/** Ends this device's session. */
export const signOutCall = () => post('/accounts/me/sign-out', anyObject);

/** Deletes the account. Its members stay in their groups, unlinked. */
export const deleteAccountCall = () => post('/accounts/me/delete', anyObject);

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
  call(`${groupPath(groupId, 'members', memberId)}/${action}`, links, {
    method: 'POST',
    auth,
    body,
  });

/** The security log of a group, newest first. */
export const securityLogCall = (groupId: string, auth: GroupAuth) =>
  call(groupPath(groupId, 'security-log'), (json) => SecurityLogResponse.safeParse(json).data, {
    auth,
  });
