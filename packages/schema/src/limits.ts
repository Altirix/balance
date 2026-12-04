/**
 * Size limits of every string and list in the schemas (security review M1-15, F1).
 * Each string has a largest length and each list a largest item count, so no refinement,
 * pattern, or transform ever runs on input of attacker-chosen size. Zod counts string lengths in
 * code points (a surrogate pair counts once). The HTML `maxLength` attribute counts UTF-16 units,
 * so a form field with the same `maxLength` never produces a value over the limit.
 */

/** Largest number of events in one push (02 Architecture section 7). */
export const MAX_PUSH_EVENTS = 200;

/** Largest length of the human-readable `reason` in a push result. */
export const MAX_PUSH_REASON_LENGTH = 500;

/** Largest length of the `message` of an error response body. */
export const MAX_ERROR_MESSAGE_LENGTH = 500;

/** Largest pull page size. The architecture doc gives no limit; this is a chosen guard. */
export const MAX_PULL_LIMIT = 500;

/**
 * Largest number of `member.added` events in a create request: the creator plus members typed on
 * the create form (05 User flows 3a). The docs give no limit; this is a chosen guard.
 */
export const MAX_INITIAL_MEMBERS = 50;

/**
 * Largest number of members in a group, and so of rows in any per-member list (payers, shares,
 * split participants, item assignees). Same value as `quota.maxMembersPerGroup` in
 * config/limits.json; the operator may set a lower quota but not a higher one.
 */
export const MAX_MEMBERS_PER_GROUP = 200;

/** Largest number of receipt lines in an item split (04 Algorithms section 3). A chosen guard. */
export const MAX_RECEIPT_ITEMS = 200;

/** Largest number of item rows on an expense: the receipt lines plus discount, tax, and tip. */
export const MAX_EXPENSE_ITEM_ROWS = MAX_RECEIPT_ITEMS + 3;

/** Largest number of active periods of one member (D14). A chosen guard. */
export const MAX_MEMBER_PERIODS = 50;

/**
 * Largest number of occurrences of one recurring bill that the worker posts in one tick
 * (02 Architecture section 5f). The rest post on the next tick.
 */
export const MAX_RECURRING_CATCH_UP = 400;

/** Largest length of a group name. */
export const MAX_GROUP_NAME_LENGTH = 100;

/** Largest length of a member name. */
export const MAX_MEMBER_NAME_LENGTH = 100;

/** Largest length of an expense or recurring bill title. */
export const MAX_TITLE_LENGTH = 200;

/** Largest length of an expense item label. */
export const MAX_ITEM_LABEL_LENGTH = 200;

/** Largest length of a preset name. */
export const MAX_PRESET_NAME_LENGTH = 100;

/** Largest length of a custom category name. */
export const MAX_CATEGORY_NAME_LENGTH = 60;

/** Largest length of a category icon key or emoji sequence. */
export const MAX_CATEGORY_ICON_LENGTH = 32;

/** Largest length of a stored payment handle value. */
export const MAX_PAYMENT_HANDLE_LENGTH = 200;

/** Largest length of a free text note. */
export const MAX_NOTE_LENGTH = 2000;

/** Largest length of an IANA time zone name. */
export const MAX_TIME_ZONE_LENGTH = 64;

/** Largest length of a rate decimal string. */
export const MAX_RATE_LENGTH = 32;

/**
 * Smallest usable exchange rate is 10 to this power (04 Algorithms section 4.2). A chosen guard
 * against absurd rates: it matches the smallest step of the `numeric(20,10)` rate column.
 * Checked in core (`parseRate`), not by the `Rate` schema.
 */
export const MIN_RATE_POWER_OF_TEN = -10;

/**
 * Every usable exchange rate is below 10 to this power (04 Algorithms section 4.2). A chosen guard
 * against absurd rates: it matches the 10 integer digits of the `numeric(20,10)` rate column.
 * Checked in core (`parseRate`), not by the `Rate` schema.
 */
export const MAX_RATE_POWER_OF_TEN = 10;

/**
 * Most calendar days that a rate lock looks back from the expense date for a published rate
 * (D12: weekends and holidays). A chosen guard: the longest ECB gap (Good Friday to Easter
 * Monday) is 4 days.
 */
export const MAX_RATE_LOOKBACK_DAYS = 7;

/** Largest length of a device ID. */
export const MAX_DEVICE_ID_LENGTH = 64;

/** Length of a canonical UUID string. */
export const UUID_LENGTH = 36;

/** Length of a calendar date `YYYY-MM-DD`. */
export const ISO_DATE_LENGTH = 10;

/** Largest length of a UTC timestamp: `YYYY-MM-DDTHH:MM:SS.fffffffffZ` (nanoseconds). */
export const MAX_TIMESTAMP_LENGTH = 30;

/** Length of a lower-case hex SHA-256 digest. */
export const SHA256_HEX_LENGTH = 64;

/**
 * First year a calendar date or timestamp may have (F6). Postgres rejects year 0, and no group
 * has expenses from before this year.
 */
export const MIN_YEAR = 2000;

/** Last year a calendar date or timestamp may have (F6). */
export const MAX_YEAR = 2100;

/**
 * Shortest group PIN (D03). D03 sets no length, so this is a chosen guard: 6 digits give one
 * million values, which the per-group attempt budget (config/limits.json) makes slow to guess.
 */
export const MIN_PIN_LENGTH = 6;

/** Longest group PIN (D03). Long enough for a passphrase of digits, short enough to type. */
export const MAX_PIN_LENGTH = 12;

/**
 * Default of `upload.maxInFlight` in config/limits.json (security review M3-14, S1): attachment
 * bodies that one API process reads and holds at once. Each holds up to `MAX_ATTACHMENT_BYTES`,
 * so the default caps upload memory at about 16 MiB. Over it the upload gets 429 before any body
 * byte is read.
 */
export const DEFAULT_UPLOAD_MAX_IN_FLIGHT = 8;

/**
 * Default of `upload.maxInFlightPerIp` (S1): attachment bodies that one client IP key (an IPv4
 * address or an IPv6 /64) may have in flight at once. The web client uploads one file at a time.
 */
export const DEFAULT_UPLOAD_MAX_IN_FLIGHT_PER_IP = 2;

/**
 * Default of `upload.bodyDeadlineSeconds` (S1): most seconds to receive one attachment body after
 * its slot was given. A slower body is cancelled and gets 408. Below the 30 second request
 * timeout of the server, so the API answers first.
 */
export const DEFAULT_UPLOAD_BODY_DEADLINE_SECONDS = 20;

/** Largest allowed `upload.bodyDeadlineSeconds`. A chosen guard against a typing mistake. */
export const MAX_UPLOAD_BODY_DEADLINE_SECONDS = 300;

/** Default of `upload.busyRetrySeconds` (S1): `Retry-After` of a 429 for a full upload slot. */
export const DEFAULT_UPLOAD_BUSY_RETRY_SECONDS = 3;

/** Largest allowed `upload.busyRetrySeconds`. */
export const MAX_UPLOAD_BUSY_RETRY_SECONDS = 3_600;
