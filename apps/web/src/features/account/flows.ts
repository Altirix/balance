import {
  CODE_INCORRECT_CODE,
  LAST_PASSKEY_CODE,
  PASSKEY_FAILED_CODE,
  SESSION_INVALID_CODE,
  normalizeRecoveryCode,
  type AccountResponse,
} from '@balance/schema';
import { ApiError } from '../../api/client';
import {
  addPasskeyCall,
  addPasskeyOptions,
  claimPairCall,
  createAccountCall,
  createOptions,
  deleteAccountCall,
  meCall,
  newRecoveryCall,
  recoverCall,
  removePasskeyCall,
  signInCall,
  signInOptions,
  signOutCall,
  startPairCall,
} from '../../api/accounts';
import { newGroupToken } from '../../group/token';
import { newRecoveryCode } from './codes';
import { makePasskey, usePasskey } from './passkey';
import { forgetSession, keepSession } from './session';

/**
 * The account steps of the account screen (D51). Sessions, pairing codes and recovery codes are
 * made on this device; the server keeps only their hashes. Nothing here is logged.
 */

/** Why a step failed, for the screen. */
export type AccountProblem =
  'cancelled' | 'passkey' | 'session' | 'code' | 'last_passkey' | 'busy' | 'offline' | 'failed';

/** Maps any error of a step to a problem the screen can show. */
export function accountProblem(error: unknown): AccountProblem {
  if (error instanceof ApiError) {
    if (error.kind === 'network') return 'offline';
    if (error.status === 429) return 'busy';
    if (error.code === SESSION_INVALID_CODE) return 'session';
    if (error.code === PASSKEY_FAILED_CODE) return 'passkey';
    if (error.code === CODE_INCORRECT_CODE) return 'code';
    if (error.code === LAST_PASSKEY_CODE) return 'last_passkey';
    return 'failed';
  }
  // The browser throws NotAllowedError when the person closes its prompt.
  if (error instanceof Error && error.name === 'NotAllowedError') return 'cancelled';
  return 'passkey';
}

/** A new account with its first passkey. Returns the account and the code to show once. */
export async function createAccount(
  label: string,
): Promise<{ account: AccountResponse; recoveryCode: string }> {
  const { challenge_id, options } = await createOptions(label);
  const answer = await makePasskey(options);
  const session = newGroupToken();
  const recoveryCode = newRecoveryCode();
  const account = await createAccountCall({
    challengeId: challenge_id,
    answer,
    label,
    session,
    recoveryCode,
  });
  await keepSession(session);
  return { account, recoveryCode };
}

/** Signs this device in with a passkey. */
export async function signIn(): Promise<AccountResponse> {
  const { challenge_id, options } = await signInOptions();
  const answer = await usePasskey(options);
  const session = newGroupToken();
  const account = await signInCall({ challengeId: challenge_id, answer, session });
  await keepSession(session);
  return account;
}

/** Signs this device in with the recovery code. Returns the new code to show once. */
export async function recover(
  typed: string,
): Promise<{ account: AccountResponse; recoveryCode: string }> {
  const code = normalizeRecoveryCode(typed);
  // A code of the wrong shape never goes to the server: it reads as a wrong code.
  if (code === null) throw new ApiError('http', 403, CODE_INCORRECT_CODE);
  const session = newGroupToken();
  const recoveryCode = newRecoveryCode();
  const account = await recoverCall({
    code,
    next: recoveryCode,
    session,
  });
  await keepSession(session);
  return { account, recoveryCode };
}

/** Signs this device in with a pairing code from a signed-in device. */
export async function claimPair(code: string): Promise<AccountResponse> {
  const session = newGroupToken();
  const account = await claimPairCall({ code, session });
  await keepSession(session);
  return account;
}

/** The account of this device. Forgets a session the server no longer knows. */
export async function readAccount(): Promise<AccountResponse | null> {
  try {
    return await meCall();
  } catch (error) {
    if (error instanceof ApiError && error.code === SESSION_INVALID_CODE) {
      await forgetSession();
      return null;
    }
    throw error;
  }
}

/** One more passkey for the signed-in account. */
export async function addPasskey(label: string): Promise<AccountResponse> {
  const { challenge_id, options } = await addPasskeyOptions();
  const answer = await makePasskey(options);
  return addPasskeyCall({ challengeId: challenge_id, answer, label });
}

/** Removes one passkey. */
export const removePasskey = (id: number) => removePasskeyCall(id);

/** Replaces the recovery code. Returns the new code to show once. */
export async function renewRecovery(): Promise<string> {
  const code = newRecoveryCode();
  await newRecoveryCall(code);
  return code;
}

/** Offers a pairing code for 5 minutes. Returns the code for the link. */
export async function startPair(): Promise<string> {
  const code = newGroupToken();
  await startPairCall(code);
  return code;
}

/** Ends the session of this device. The device forgets it even when the server is not reached. */
export async function signOut(): Promise<void> {
  try {
    await signOutCall();
  } finally {
    await forgetSession();
  }
}

/** Deletes the account, then forgets the session. */
export async function deleteAccount(): Promise<void> {
  await deleteAccountCall();
  await forgetSession();
}
