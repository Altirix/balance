import { z } from 'zod';
import { GroupToken, MemberLinkInfo } from './groups';
import { MemberId } from './ids';
import { MAX_MEMBERS_PER_GROUP } from './limits';
import { IsoDate } from './primitives';

/**
 * Optional accounts (D52). An account has no email, no name, and no password: only passkeys and
 * one recovery code. A member who links their account to their member in a group locks that
 * member: only a device signed in to the account can change its name or payment details, roll
 * it back, or write events as it. The server stores the public key of each passkey and SHA-256
 * hashes of sessions, pairing codes, and the recovery code. No secret is ever in a URL path or
 * query.
 */

/**
 * Account session: the proof that this device signed in to an account. Same format and entropy as
 * a group token. The device makes it, so a lost response cannot lose it; the server stores its
 * SHA-256. Sent in `ACCOUNT_SESSION_HEADER`.
 */
export const AccountSession = GroupToken;
/** Account session type. */
export type AccountSession = z.infer<typeof AccountSession>;

/** Request header that carries the account session of this device. */
export const ACCOUNT_SESSION_HEADER = 'X-Account-Session';

/**
 * Pairing code of "Add a device": a signed-in device makes it and shows it as a QR code. It is
 * good for `PAIR_CODE_TTL_SECONDS` and for one use. Same format as a group token.
 */
export const PairCode = GroupToken;
/** Pairing code type. */
export type PairCode = z.infer<typeof PairCode>;

/** Seconds a pairing code stays good. */
export const PAIR_CODE_TTL_SECONDS = 300;

/** Seconds a passkey challenge stays good. */
export const PASSKEY_CHALLENGE_TTL_SECONDS = 300;

/** Characters of a recovery code: Crockford base32, upper case, no I, L, O or U. */
export const RECOVERY_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Characters in a recovery code: 25 of 32 symbols give 125 random bits. */
export const RECOVERY_CODE_LENGTH = 25;

/**
 * Recovery code, in canonical form: 25 upper-case Crockford base32 characters with no dashes. The
 * device makes it and shows it once, in groups of five. The server stores its SHA-256 only: 125
 * random bits cannot be guessed, so a fast hash is enough, like for a group token.
 */
export const RecoveryCode = z
  .string()
  .length(RECOVERY_CODE_LENGTH)
  .regex(/^[0-9A-HJKMNP-TV-Z]+$/, 'Expected a recovery code');
/** Recovery code type. */
export type RecoveryCode = z.infer<typeof RecoveryCode>;

/** Typed symbols in canonical form: no spaces or dashes, upper case, O as 0, I and L as 1. */
function canonicalSymbols(typed: string): string {
  return typed.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
}

/**
 * Turns a recovery code as a person typed it into its canonical form: spaces and dashes go,
 * letters go upper case, and the look-alikes O, I and L read as 0, 1 and 1. Returns null when the
 * result is not a recovery code.
 */
export function normalizeRecoveryCode(typed: string): string | null {
  const code = canonicalSymbols(typed);
  return RecoveryCode.safeParse(code).success ? code : null;
}

/** Shows a recovery code in groups of five, for reading and writing down. */
export function formatRecoveryCode(code: string): string {
  return (code.match(/.{1,5}/g) ?? []).join('-');
}

/** Error code (403): the push writes as a linked member, and the request is not signed in as it. */
export const ACCOUNT_REQUIRED_CODE = 'account_required';
/** Error code (401): the account session of the request is missing or not valid. */
export const SESSION_INVALID_CODE = 'session_invalid';
/** Error code (403): the passkey answer did not check out. */
export const PASSKEY_FAILED_CODE = 'passkey_failed';
/** Error code (403): the recovery code or pairing code is not right, or it ran out. */
export const CODE_INCORRECT_CODE = 'code_incorrect';
/** Error code (409): the member is linked already, or this account is linked to another member. */
export const MEMBER_LINKED_CODE = 'member_linked';
/** Error code (409): the last passkey of an account cannot be removed. */
export const LAST_PASSKEY_CODE = 'last_passkey';

/** Longest label of a passkey, as the device names it ("Phone", "Laptop"). */
export const MAX_PASSKEY_LABEL_LENGTH = 40;

/** A passkey label: plain text, at most `MAX_PASSKEY_LABEL_LENGTH` characters. */
export const PasskeyLabel = z
  .string()
  .trim()
  .min(1)
  .max(MAX_PASSKEY_LABEL_LENGTH)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u, 'Expected plain text');

/**
 * A WebAuthn answer of the browser, as JSON. The server library checks every field; here only the
 * shape of an object is checked. The JSON body limit bounds its size.
 */
export const PasskeyAnswer = z.record(z.string(), z.unknown());

/** Response body of a passkey options route: the challenge and the options for the browser. */
export const PasskeyOptionsResponse = z.strictObject({
  challenge_id: z.uuid(),
  options: z.record(z.string(), z.unknown()),
});
/** Passkey options response type. */
export type PasskeyOptionsResponse = z.infer<typeof PasskeyOptionsResponse>;

/**
 * Body of `POST /v1/accounts`: a new account with its first passkey. `session` becomes the session
 * of this device and `recovery_code` the recovery code of the account.
 */
export const CreateAccountRequest = z.strictObject({
  challenge_id: z.uuid(),
  answer: PasskeyAnswer,
  label: PasskeyLabel,
  session: AccountSession,
  recovery_code: RecoveryCode,
});
/** Create account request type. */
export type CreateAccountRequest = z.infer<typeof CreateAccountRequest>;

/** Body of `POST /v1/accounts/sign-in`: a passkey answer. `session` becomes this device's. */
export const SignInRequest = z.strictObject({
  challenge_id: z.uuid(),
  answer: PasskeyAnswer,
  session: AccountSession,
});
/** Sign in request type. */
export type SignInRequest = z.infer<typeof SignInRequest>;

/** Body of `POST /v1/accounts/me/passkeys`: one more passkey for the signed-in account. */
export const AddPasskeyRequest = z.strictObject({
  challenge_id: z.uuid(),
  answer: PasskeyAnswer,
  label: PasskeyLabel,
});
/** Add passkey request type. */
export type AddPasskeyRequest = z.infer<typeof AddPasskeyRequest>;

/**
 * Body of `POST /v1/accounts/recover`: a lost passkey. The recovery code signs this device in and
 * is replaced by `new_recovery_code`. Every other session of the account ends. The device then
 * adds a passkey.
 */
export const RecoverAccountRequest = z.strictObject({
  recovery_code: RecoveryCode,
  new_recovery_code: RecoveryCode,
  session: AccountSession,
});
/** Recover account request type. */
export type RecoverAccountRequest = z.infer<typeof RecoverAccountRequest>;

/** Body of `POST /v1/accounts/me/recovery`: a new recovery code for the signed-in account. */
export const NewRecoveryCodeRequest = z.strictObject({
  recovery_code: RecoveryCode,
});
/** New recovery code request type. */
export type NewRecoveryCodeRequest = z.infer<typeof NewRecoveryCodeRequest>;

/** Body of `POST /v1/accounts/me/pair`: a signed-in device offers a pairing code. */
export const StartPairRequest = z.strictObject({
  code: PairCode,
});
/** Start pair request type. */
export type StartPairRequest = z.infer<typeof StartPairRequest>;

/**
 * Device code (D52), the other way to add a device: the new device shows it in a QR code and a
 * link, and a signed-in device scans the code or pastes the link, then approves. Same format as a
 * group token: 128 random bits, one use, `PAIR_CODE_TTL_SECONDS`. The new device also keeps a
 * `DeviceSecret` that never leaves it until it collects its session, so a code seen over a
 * shoulder signs nobody in.
 */
export const DeviceCode = GroupToken;
/** The secret of a device code, made on the new device. Stored as its SHA-256. */
export const DeviceSecret = GroupToken;
/**
 * Symbols of the match code: both screens show it, made from the device code, so a person can
 * check by eye that they approve the device in their hand. Never a credential.
 */
export const DEVICE_MATCH_CODE_LENGTH = 4;

/** Body of `POST /v1/accounts/device-code`: a new device offers its code for 5 minutes. */
export const StartDeviceCodeRequest = z.strictObject({
  code: DeviceCode,
  secret: DeviceSecret,
  /** What the approving device shows, such as "Firefox on Linux". Made from the user agent. */
  label: PasskeyLabel,
});
/** Start device code request type. */
export type StartDeviceCodeRequest = z.infer<typeof StartDeviceCodeRequest>;

/** Body of `POST /v1/accounts/device-code/claim`: the new device asks for its session. */
export const ClaimDeviceCodeRequest = z.strictObject({
  code: DeviceCode,
  secret: DeviceSecret,
  session: AccountSession,
});
/** Claim device code request type. */
export type ClaimDeviceCodeRequest = z.infer<typeof ClaimDeviceCodeRequest>;

/** Body of `.../device-code/peek` and `.../device-code/approve`: the code from the QR or link. */
export const ApproveDeviceCodeRequest = z.strictObject({ code: DeviceCode });
/** Approve device code request type. */
export type ApproveDeviceCodeRequest = z.infer<typeof ApproveDeviceCodeRequest>;

/** Answer of `POST /v1/accounts/me/device-code/peek`: what the code's device calls itself. */
export const DeviceCodeInfo = z.strictObject({ label: PasskeyLabel });
/** Device code info type. */
export type DeviceCodeInfo = z.infer<typeof DeviceCodeInfo>;

/** Answer of a claim while no device has approved the code yet (202). */
export const DEVICE_CODE_WAITING = 'waiting';

/** Body of `POST /v1/accounts/pair`: a new device uses a pairing code to sign in. */
export const ClaimPairRequest = z.strictObject({
  code: PairCode,
  session: AccountSession,
});
/** Claim pair request type. */
export type ClaimPairRequest = z.infer<typeof ClaimPairRequest>;

/** One passkey of an account, as its owner sees it. No key, no credential ID. */
export const PasskeyInfo = z.strictObject({
  id: z.int().min(1),
  label: z.string().max(MAX_PASSKEY_LABEL_LENGTH),
  created_on: IsoDate,
  last_used_on: IsoDate,
});
/** Passkey info type. */
export type PasskeyInfo = z.infer<typeof PasskeyInfo>;

/** Response body of `GET /v1/accounts/me` and the account routes that sign a device in. */
export const AccountResponse = z.strictObject({
  account_id: z.uuid(),
  created_on: IsoDate,
  passkeys: z.array(PasskeyInfo).max(100, { abort: true }),
  /** Devices signed in to the account, this one included. */
  sessions: z.int().min(0),
});
/** Account response type. */
export type AccountResponse = z.infer<typeof AccountResponse>;

/**
 * Response body of the member link routes: the linked members of the group, and the member that
 * the account of the request is linked to, or null.
 */
export const MemberLinksResponse = z.strictObject({
  member_links: z.array(MemberLinkInfo).max(MAX_MEMBERS_PER_GROUP, { abort: true }),
  acting_member_id: MemberId.nullable(),
  admins: z.array(MemberId).max(MAX_MEMBERS_PER_GROUP, { abort: true }),
});

/** Kinds of entries in the security log of a group (D52). */
export const SECURITY_LOG_KINDS = [
  'linked',
  'unlinked',
  'claim_link',
  'admin_added',
  'admin_left',
  'reset_started',
  'reset_voted',
  'reset_cancelled',
  'reset_done',
] as const;

/** Response body of `GET /v1/groups/{id}/security-log`: newest first. */
export const SecurityLogResponse = z.strictObject({
  entries: z
    .array(
      z.strictObject({
        on: IsoDate,
        kind: z.enum(SECURITY_LOG_KINDS),
        member_id: MemberId,
        actor_member_id: MemberId.nullable(),
      }),
    )
    .max(100, { abort: true }),
});
/** Security log response type. */
export type SecurityLogResponse = z.infer<typeof SecurityLogResponse>;
/** Member links response type. */
export type MemberLinksResponse = z.infer<typeof MemberLinksResponse>;
