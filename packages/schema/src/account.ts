import { z } from 'zod/mini';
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
export type AccountSession = z.infer<typeof AccountSession>;

/** Request header that carries the account session of this device. */
export const ACCOUNT_SESSION_HEADER = 'X-Account-Session';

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
  .check(
    z.length(RECOVERY_CODE_LENGTH),
    z.regex(/^[0-9A-HJKMNP-TV-Z]+$/, 'Expected a recovery code'),
  );
export type RecoveryCode = z.infer<typeof RecoveryCode>;

/**
 * Symbols of a sign-in code (a pairing code or a device code): 8 of the recovery code's 32 give
 * 40 random bits. It is short enough to type from the other screen. Guessing stays out of reach:
 * a code works once, for `PAIR_CODE_TTL_SECONDS`, and the per-IP account limit caps tries.
 */
export const SIGN_IN_CODE_LENGTH = 8;

/** A sign-in code in canonical form: upper-case Crockford base32 with no dash. */
export const SignInCode = z
  .string()
  .check(
    z.length(SIGN_IN_CODE_LENGTH),
    z.regex(/^[0-9A-HJKMNP-TV-Z]+$/, 'Expected a sign-in code'),
  );

/**
 * Pairing code of "Add a device": a signed-in device makes it and shows it as a QR code and as
 * text to type. It is good for `PAIR_CODE_TTL_SECONDS` and for one use.
 */
export const PairCode = SignInCode;
export type PairCode = z.infer<typeof PairCode>;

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

/** A sign-in code as typed, in canonical form, or null when it is not one. */
export function normalizeSignInCode(typed: string): string | null {
  const code = canonicalSymbols(typed);
  return SignInCode.safeParse(code).success ? code : null;
}

/** Shows a recovery code in groups of five, for reading and writing down. */
export function formatRecoveryCode(code: string): string {
  return (code.match(/.{1,5}/g) ?? []).join('-');
}

/** Shows a sign-in code in two groups of four: 4F7K-9TQ2. */
export function formatSignInCode(code: string): string {
  return (code.match(/.{1,4}/g) ?? []).join('-');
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
/** The server signs in through SSO only, or this account must link SSO first (D57). */
export const SSO_ONLY_CODE = 'sso_only';
/** Removing this way in would leave the account with none (D57). */
export const LAST_WAY_IN_CODE = 'last_way_in';
/** The SSO identity is linked to another account (D57). */
export const SSO_IN_USE_CODE = 'sso_in_use';
/** The account has no SSO link (D57). */
export const NO_SSO_CODE = 'no_sso';
/** The provider could not be reached (D57). */
export const SSO_UNAVAILABLE_CODE = 'sso_unavailable';
/** 403: the operator makes the groups here, so a new account needs the link of one (D64). */
export const GROUP_NEEDED_CODE = 'group_needed';

/**
 * How an SSO sign-in ended (D57): the `sso` query parameter of `/account` after the callback.
 * `signed_in` and `linked` succeeded; `created` is a sign-in that made the account. `no_account`:
 * the start asked for an existing account only, and this identity has none.
 */
export const SSO_RESULTS = [
  'signed_in',
  'created',
  'linked',
  'no_account',
  'cancelled',
  'not_allowed',
  'in_use',
  'already_linked',
  'expired',
  'unavailable',
  'failed',
] as const;
export type SsoResult = (typeof SSO_RESULTS)[number];

/**
 * Body of the SSO sign-in start: the session the device made, as for the other sign-ins.
 * `existing_only`: open the account of this identity, and make none when it has none.
 */
export const StartSsoRequest = z.strictObject({
  session: AccountSession,
  existing_only: z.optional(z.boolean()),
});
export type StartSsoRequest = z.infer<typeof StartSsoRequest>;

/** Answer of an SSO start: the provider's sign-in page to open. */
export const SsoStartResponse = z.strictObject({ url: z.url({ protocol: /^https?$/ }) });
export type SsoStartResponse = z.infer<typeof SsoStartResponse>;

/** Longest label of a passkey, as the device names it ("Phone", "Laptop"). */
export const MAX_PASSKEY_LABEL_LENGTH = 40;

/** A passkey label: plain text, at most `MAX_PASSKEY_LABEL_LENGTH` characters. */
export const PasskeyLabel = z
  .string()
  .check(
    z.trim(),
    z.minLength(1),
    z.maxLength(MAX_PASSKEY_LABEL_LENGTH),
    z.regex(/^[^\p{Cc}\p{Cf}]+$/u, 'Expected plain text'),
  );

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
export type CreateAccountRequest = z.infer<typeof CreateAccountRequest>;

/** Body of `POST /v1/accounts/sign-in`: a passkey answer. `session` becomes this device's. */
export const SignInRequest = z.strictObject({
  challenge_id: z.uuid(),
  answer: PasskeyAnswer,
  session: AccountSession,
});
export type SignInRequest = z.infer<typeof SignInRequest>;

/** Body of `POST /v1/accounts/me/passkeys`: one more passkey for the signed-in account. */
export const AddPasskeyRequest = z.strictObject({
  challenge_id: z.uuid(),
  answer: PasskeyAnswer,
  label: PasskeyLabel,
});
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
export type RecoverAccountRequest = z.infer<typeof RecoverAccountRequest>;

/** Body of `POST /v1/accounts/me/recovery`: a new recovery code for the signed-in account. */
export const NewRecoveryCodeRequest = z.strictObject({
  recovery_code: RecoveryCode,
});
export type NewRecoveryCodeRequest = z.infer<typeof NewRecoveryCodeRequest>;

/** Body of `POST /v1/accounts/me/pair`: a signed-in device offers a pairing code. */
export const StartPairRequest = z.strictObject({
  code: PairCode,
});
export type StartPairRequest = z.infer<typeof StartPairRequest>;

/**
 * Device code (D52), the other way to add a device: the new device shows it as a QR code and as
 * text, and a signed-in device scans or types it, then approves. A sign-in code, one use,
 * `PAIR_CODE_TTL_SECONDS`. The new device also keeps a `DeviceSecret` that never leaves it until
 * it collects its session, so only the device that showed the code can collect that session.
 *
 * A code seen over a shoulder can still be approved by the wrong account: the new device would
 * then sign in to the observer's account. So the approval is checked both ways (Fable review,
 * A3): both devices get the same `DeviceCheck`, made from the approving account and the code's
 * secret, and the new device keeps its session only once the person says both screens match.
 */
export const DeviceCode = SignInCode;
/** The secret of a device code, made on the new device. Stored as its SHA-256. */
export const DeviceSecret = GroupToken;

/** Body of `POST /v1/accounts/device-code`: a new device offers its code for 5 minutes. */
export const StartDeviceCodeRequest = z.strictObject({
  code: DeviceCode,
  secret: DeviceSecret,
  /**
   * What the approving device shows, such as "Firefox on Linux". Made from the user agent, and
   * only what the new device says about itself: nothing checks it.
   */
  label: PasskeyLabel,
});
export type StartDeviceCodeRequest = z.infer<typeof StartDeviceCodeRequest>;

/** Body of `POST /v1/accounts/device-code/claim`: the new device asks for its session. */
export const ClaimDeviceCodeRequest = z.strictObject({
  code: DeviceCode,
  secret: DeviceSecret,
  session: AccountSession,
});
export type ClaimDeviceCodeRequest = z.infer<typeof ClaimDeviceCodeRequest>;

/** Body of `.../device-code/peek` and `.../device-code/approve`: the code, scanned or typed. */
export const ApproveDeviceCodeRequest = z.strictObject({ code: DeviceCode });
export type ApproveDeviceCodeRequest = z.infer<typeof ApproveDeviceCodeRequest>;

/** Answer of `POST /v1/accounts/me/device-code/peek`: what the code's device calls itself. */
export const DeviceCodeInfo = z.strictObject({ label: PasskeyLabel });
export type DeviceCodeInfo = z.infer<typeof DeviceCodeInfo>;

/** Digits of a `DeviceCheck`. */
export const DEVICE_CHECK_LENGTH = 4;

/**
 * The check of an approved device code: digits that both devices show, so the person can see that
 * the new device is signed in to their own account. The server makes it from the approving
 * account and the code's secret; another account approving the same code gets other digits.
 */
export const DeviceCheck = z
  .string()
  .check(z.length(DEVICE_CHECK_LENGTH), z.regex(/^[0-9]+$/, 'Expected a device check'));
export type DeviceCheck = z.infer<typeof DeviceCheck>;

/** Answer of `POST /v1/accounts/me/device-code/approve`: the check to show on this device. */
export const DeviceCodeApproved = z.strictObject({ check: DeviceCheck });
export type DeviceCodeApproved = z.infer<typeof DeviceCodeApproved>;

/** Answer of a claim while no device has approved the code yet (202). */
export const DEVICE_CODE_WAITING = 'waiting';

/** Body of `POST /v1/accounts/pair`: a new device uses a pairing code to sign in. */
export const ClaimPairRequest = z.strictObject({
  code: PairCode,
  session: AccountSession,
});
export type ClaimPairRequest = z.infer<typeof ClaimPairRequest>;

/** One passkey of an account, as its owner sees it. No key, no credential ID. */
export const PasskeyInfo = z.strictObject({
  id: z.int().check(z.gte(1)),
  label: z.string().check(z.maxLength(MAX_PASSKEY_LABEL_LENGTH)),
  created_on: IsoDate,
  last_used_on: IsoDate,
});
export type PasskeyInfo = z.infer<typeof PasskeyInfo>;

/** Response body of `GET /v1/accounts/me` and the account routes that sign a device in. */
export const AccountResponse = z.strictObject({
  account_id: z.uuid(),
  created_on: IsoDate,
  passkeys: z.array(PasskeyInfo).check(z.maxLength(100, { abort: true })),
  /** Devices signed in to the account, this one included. */
  sessions: z.int().check(z.gte(0)),
  /** The SSO link (D57), or null. */
  sso: z.nullable(z.strictObject({ linked_on: IsoDate, last_used_on: IsoDate })),
  /** True when the account has a recovery code. An SSO-only account has none. */
  recovery: z.boolean(),
  /** True when this session opens the account screen only, until the account links SSO. */
  link_only: z.boolean(),
});
export type AccountResponse = z.infer<typeof AccountResponse>;

/**
 * Answer of an approved `POST /v1/accounts/device-code/claim`: the account, and the check the new
 * device shows before it keeps the session. If the person says the screens differ, the device
 * signs that session out (`/accounts/me/sign-out`) and forgets it.
 */
export const DeviceCodeClaimed = z.extend(AccountResponse, { check: DeviceCheck });
export type DeviceCodeClaimed = z.infer<typeof DeviceCodeClaimed>;

/**
 * Response body of the member link routes: the linked members of the group, and the member that
 * the account of the request is linked to, or null.
 */
export const MemberLinksResponse = z.strictObject({
  member_links: z.array(MemberLinkInfo).check(z.maxLength(MAX_MEMBERS_PER_GROUP, { abort: true })),
  acting_member_id: z.nullable(MemberId),
  admins: z.array(MemberId).check(z.maxLength(MAX_MEMBERS_PER_GROUP, { abort: true })),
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
        actor_member_id: z.nullable(MemberId),
      }),
    )
    .check(z.maxLength(100, { abort: true })),
});
export type SecurityLogResponse = z.infer<typeof SecurityLogResponse>;
export type MemberLinksResponse = z.infer<typeof MemberLinksResponse>;
