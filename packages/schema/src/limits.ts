/**
 * Size limits of every string and list in the schemas (M1 security review, F1).
 * Each string has a largest length and each list a largest item count, so no refinement,
 * pattern, or transform ever runs on input of attacker-chosen size. Zod counts string lengths in
 * code points (a surrogate pair counts once). The HTML `maxLength` attribute counts UTF-16 units,
 * so a form field with the same `maxLength` never produces a value over the limit.
 */

/** Largest number of events in one push (02 Architecture section 5.6). */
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

/**
 * Largest number of item rows on an expense: the receipt lines plus discount, tax, service, and
 * tip.
 */
export const MAX_EXPENSE_ITEM_ROWS = MAX_RECEIPT_ITEMS + 4;

/**
 * Largest quantity of one receipt line. Display only; above `SCAN_MAX_QUANTITY`, so every
 * scan draft fits. A chosen guard.
 */
export const MAX_ITEM_QUANTITY = 9_999;

/**
 * Most (item, member) rows in one `expense.items_assigned` event. A tap sends 1 row. A
 * "split the rest among everyone" action on a large receipt sends several events. A chosen guard.
 */
export const MAX_ITEM_ASSIGNMENTS_PER_EVENT = 400;

/**
 * Most assignee entries of one item split: the sum of `assignees.length` over all receipt lines
 * (M5 review, U1). The cost of deriving a receipt follows this number, so the fold refuses a split over
 * it (`RECEIPT_TOO_LARGE`) on create, update, and assignment. A busy receipt of 50 lines shared by
 * 10 members holds 500 entries. A chosen guard.
 */
export const MAX_RECEIPT_ASSIGNEE_ENTRIES = 2_000;

/**
 * Most tax groups (one for each tax code, such as VAT A 20% and Z 0%) on one receipt. Real
 * receipts show 1 to 4 rates. A chosen guard.
 */
export const MAX_RECEIPT_TAX_GROUPS = 8;

/**
 * Scale of a stored receipt position (02 Architecture 13.5): a box on a kept receipt picture is
 * normalised to the picture (0 to 1) and stored as whole ten-thousandths (0 to 10,000), so it
 * survives any resize and carries no float. 0 is the left or top edge, 10,000 the right or bottom.
 */
export const RECEIPT_BOX_SCALE = 10_000;

/**
 * Most receipt pictures (processed strips) recorded on one item split. Same value as
 * `MAX_ATTACHMENTS_PER_OWNER`: each picture is an attachment of the expense.
 */
export const MAX_RECEIPT_PICTURES = 5;

/**
 * Largest `top` of a receipt picture in the joined view, in ten-thousandths of the picture width
 * (`RECEIPT_BOX_SCALE` is one width). 1,000,000 is 100 widths: far past 12 photos of a long
 * receipt. A guard against a broken value.
 */
export const MAX_RECEIPT_PICTURE_TOP = 1_000_000;

/** Longest tax code of a receipt line, such as `A`, `Z`, `T`, or `TX`. */
export const MAX_TAX_CODE_LENGTH = 4;

/** Longest tax rate text: a percent with up to 4 decimals, such as `8.875` or `100`. */
export const MAX_TAX_RATE_LENGTH = 8;

/** Largest number of active periods of one member (D14). A chosen guard. */
export const MAX_MEMBER_PERIODS = 50;

/**
 * Largest number of occurrences of one recurring bill that the worker posts in one tick
 * (02 Architecture section 6.2). The rest post on the next tick.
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

/**
 * Most custom categories of a group that are not archived (F15-A2), top-level and sub-categories
 * together (D37). The categories screen stops at
 * this number, so the category picker stays short. The server refuses a `category.created` over it
 * with the push code `CATEGORY_LIMIT`. The fold does not check it, so a log that an older server
 * accepted still folds, and two devices offline can pass it a little before they sync.
 */
export const MAX_CUSTOM_CATEGORIES = 30;

/** Largest length of a stored payment handle value. */
export const MAX_PAYMENT_HANDLE_LENGTH = 200;

/** Largest length, in characters, of the note that a payment link carries (F11). A chosen guard. */
export const MAX_PAYMENT_LINK_NOTE_LENGTH = 60;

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
 * Largest Splitwise CSV file that the importer reads, in UTF-8 bytes (F13). A chosen
 * guard: a group with 10,000 rows and 20 members is about 2 MiB.
 */
export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;

/**
 * Largest number of CSV records in one import file: header, blank lines, and the total rows
 * included (F13). A chosen guard that keeps the import plan and its events small enough to
 * check on a phone.
 */
export const MAX_IMPORT_ROWS = 10_000;

/** Largest number of columns in one import record: 5 fixed columns plus one for each member. */
export const MAX_IMPORT_COLUMNS = 5 + MAX_MEMBERS_PER_GROUP;

/** Largest length of one import cell, in UTF-16 code units. A chosen guard. */
export const MAX_IMPORT_CELL_LENGTH = 1_000;

/** Most row errors that the importer collects. After that it stops and reports the file. */
export const MAX_IMPORT_ROW_ERRORS = 100;

/**
 * Most events of one import batch, `import.committed` not counted (data model section 4, F13).
 * A Splitwise file gives at most one event for each record and one `member.added` for each new
 * member, so a legal import always fits. Core refuses a batch event past it with
 * `BATCH_SIZE_LIMIT`, on the device and on the server. It bounds the hidden events of one open
 * batch, which every device and the server keep in memory until the commit.
 */
export const MAX_IMPORT_BATCH_EVENTS = MAX_IMPORT_ROWS + MAX_MEMBERS_PER_GROUP;

/**
 * Default of `quota.maxOpenBatchesPerGroup` in config/limits.json: import batches of one group
 * that may wait for `import.committed` at the same time. A batch event that would open one more
 * gets `BATCH_OPEN_LIMIT`. A `batch.rolled_back` closes an open batch and frees its place.
 */
export const DEFAULT_MAX_OPEN_BATCHES_PER_GROUP = 2;

/** Largest allowed `quota.maxOpenBatchesPerGroup`. A guard against a typing mistake. */
export const MAX_OPEN_BATCHES_PER_GROUP = 20;

/**
 * Default of `quota.openBatchMaxAgeDays` (M4 security review, T3): an open import batch whose
 * newest event is older than this many days no longer counts toward
 * `quota.maxOpenBatchesPerGroup`. Abandoned imports then never block new ones for good.
 */
export const DEFAULT_OPEN_BATCH_MAX_AGE_DAYS = 7;

/** Largest allowed `quota.openBatchMaxAgeDays`. */
export const MAX_OPEN_BATCH_MAX_AGE_DAYS = 365;

/**
 * Default of `quota.maxBatchBytes` (T1): most counted bytes (payload at 4/3 plus 400 for each
 * event) of the events of one import batch. A batch event that would pass it gets
 * `BATCH_SIZE_LIMIT`. It bounds the work of one `import.committed`. 32 MiB holds 10,000 rows with
 * about 10 members in each row.
 */
export const DEFAULT_MAX_BATCH_BYTES = 32 * 1024 * 1024;

/**
 * How the server counts the stored bytes of one event (`eventStorageBytes` in the API): the
 * payload as compact JSON times this ratio (numerator, denominator), rounded up, plus
 * `EVENT_ROW_OVERHEAD_BYTES`. The API counts with it and the import wizard of the web app
 * predicts with it, so the two never drift apart. jsonb takes about a third more bytes than the
 * compact JSON text.
 */
export const PAYLOAD_STORAGE_RATIO = [4, 3] as const;

/**
 * Fixed bytes that the server adds for each stored event: the tuple header, about fifteen fixed
 * columns, the payload hash, and the four index entries of an event. Measured, see
 * `apps/api/src/security/quota.ts`. Groups made before this rule used 256 and are not recounted.
 */
export const EVENT_ROW_OVERHEAD_BYTES = 400;

/**
 * Counted bytes of staged batch events that cost one unit of the batch commit budgets (T1). A
 * commit costs `max(event_count, staged bytes / this)` units, at most `MAX_IMPORT_BATCH_EVENTS`.
 * So a batch of a few very wide events costs as much as its work, not as its count.
 */
export const BATCH_COMMIT_UNIT_BYTES = 4096;

/**
 * Most refused `import.committed` results that one API process remembers (T1). A commit of the
 * same batch at the same group head gets the stored result at once, without the work.
 */
export const REFUSED_COMMIT_MEMO_SIZE = 1_000;

/**
 * Default of `sync.maxRateLookupsPerPush` (T5): distinct date and currency pairs of provider rate
 * claims that the server reads for one push. A push with more gets 413 `batch_too_large`, and the
 * client sends fewer events at a time.
 */
export const DEFAULT_MAX_RATE_LOOKUPS_PER_PUSH = 50;

/**
 * Most days after a claimed rate date that the server looks for the day that makes the rate final
 * (T5). Without such a day in this range the claim gets `RATE_UNAVAILABLE`.
 */
export const RATE_FINAL_SEARCH_DAYS = 14;

/**
 * Seconds that the API keeps its list of currencies that the rate table has ever held (T5). A
 * claim in a currency outside the list gets `RATE_UNAVAILABLE` with no further read.
 */
export const RATE_QUOTES_REFRESH_SECONDS = 600;

/**
 * Default of `quota.maxInstanceAttachmentBytes` (M3 security review, S2): most attachment file
 * bytes on the whole instance, 10 GiB. It is a cap of its own, apart from
 * `quota.maxInstanceStorageBytes` (event bytes). A full file store then refuses only new uploads
 * (413 `instance_full`), and every push of events still works. Set the two caps below the disk
 * size together.
 */
export const DEFAULT_MAX_INSTANCE_ATTACHMENT_BYTES = 10_737_418_240;

/**
 * Most photos (`attachment.added` events that are not removed) that one expense or settlement may
 * hold. The server refuses an `attachment.added` over it with the push code `ATTACHMENT_LIMIT`.
 * The web app stops its picker at the same number, but still holds its own copy of the value
 * (`MAX_PHOTOS_PER_OWNER` in `apps/web/src/features/attachments/constants.ts`).
 */
export const MAX_ATTACHMENTS_PER_OWNER = 5;

/**
 * Default of `rateFetch.maxDailyMoveFactor` (M3 security review, S12): the plausibility band of
 * the worker rate job. A published rate whose ratio to the last stored day of the same currency
 * is above this factor, or below its inverse, is not stored. 1.5 lets a rate move up by 50
 * percent or down by a third in one step. Real daily moves are far smaller, so a hit is a
 * provider error or a redenomination that an operator must look at.
 */
export const DEFAULT_RATE_MAX_DAILY_MOVE_FACTOR = 1.5;

/** Smallest (exclusive) and largest `rateFetch.maxDailyMoveFactor`. The largest turns the band off. */
export const MIN_RATE_MAX_DAILY_MOVE_FACTOR = 1;
export const MAX_RATE_MAX_DAILY_MOVE_FACTOR = 1_000_000;

/**
 * Default of `upload.maxInFlight` in config/limits.json (M3 security review, S1): attachment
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

/**
 * Months with no accepted member event after which the worker deletes a group (decision O3: 24
 * months). Default of `retention.inactiveMonths` in config/limits.json. Worker posts of recurring
 * bills and reads do not count as activity.
 */
export const DEFAULT_RETENTION_INACTIVE_MONTHS = 24;

/** Smallest `retention.inactiveMonths` the config accepts. A guard against a typing mistake. */
export const MIN_RETENTION_INACTIVE_MONTHS = 3;

/**
 * Days before the planned deletion of an inactive group in which the API reports the date and the
 * app shows the warning banner (O3). Default of `retention.warningDays`. The worker deletes a
 * group only after it has been in this warning period for this many days, by its own record.
 */
export const DEFAULT_RETENTION_WARNING_DAYS = 30;

/** Smallest and largest `retention.warningDays`. */
export const MIN_RETENTION_WARNING_DAYS = 7;
export const MAX_RETENTION_WARNING_DAYS = 365;

/** Default of `retention.maxDeletesPerTick`: groups the worker deletes in one tick at most. */
export const DEFAULT_RETENTION_MAX_DELETES_PER_TICK = 20;

/** Largest `retention.maxDeletesPerTick`. */
export const MAX_RETENTION_MAX_DELETES_PER_TICK = 1000;

/**
 * Default of `retention.maxClockSkewSeconds`: when the database clock and the worker clock differ
 * by more than this, the retention job does nothing in that tick (a clock error).
 */
export const DEFAULT_RETENTION_MAX_CLOCK_SKEW_SECONDS = 300;

/** Largest `retention.maxClockSkewSeconds`. */
export const MAX_RETENTION_MAX_CLOCK_SKEW_SECONDS = 86_400;

/**
 * Default of `retention.maxDueSharePercent` (M4 security review, T8): when more than this
 * percent of the live groups are due for deletion at once, the worker deletes none in that tick
 * and logs `due_share`. A clock that jumped ahead makes many groups due together. 100 turns the
 * check off.
 */
export const DEFAULT_RETENTION_MAX_DUE_SHARE_PERCENT = 10;

/**
 * The due share check of `retention.maxDueSharePercent` applies only when at least this many
 * groups are due. A small instance can still delete its few inactive groups.
 */
export const RETENTION_DUE_SHARE_MIN_GROUPS = 5;

/*
 * Demo group (D36). The switch is `DEMO_GROUP` in the env files of the API and the worker. The
 * defaults below are the values of the optional `demo` section of config/limits.json, which a
 * test keeps in step.
 */

/** Default of `demo.resetHours`: the demo group is replaced by a fresh copy this often. */
export const DEFAULT_DEMO_RESET_HOURS = 6;

/** Shortest `demo.resetHours`. */
export const MIN_DEMO_RESET_HOURS = 1;

/**
 * Longest `demo.resetHours`: one week. Far below the shortest inactive period of the retention
 * rule (`MIN_RETENTION_INACTIVE_MONTHS`), so a demo group is always replaced long before it
 * could look idle.
 */
export const MAX_DEMO_RESET_HOURS = 168;

/**
 * Default of `demo.maxEventsPerGroup`: the event quota of a demo group. The demo is public and
 * writable by anyone, so its quota is far below `quota.maxEventsPerGroup`. A full demo refuses
 * pushes with 413 `quota_exceeded` until the next reset. It never touches another group.
 */
export const DEFAULT_DEMO_MAX_EVENTS_PER_GROUP = 5_000;

/** Default of `demo.maxGroupStorageBytes`: the counted event bytes of a demo group, 5 MiB. */
export const DEFAULT_DEMO_MAX_GROUP_STORAGE_BYTES = 5 * 1024 * 1024;

/**
 * Largest JSON export file that the client reads for a re-import (F13): 64 MiB. A group at
 * its event quota (`maxEventsPerGroup`) has a log of about this size. The client checks the file
 * size before it reads the text, so a huge file never fills the memory.
 */
export const MAX_EXPORT_FILE_BYTES = 64 * 1024 * 1024;

/**
 * Largest number of events in a JSON export file. Same value as `quota.maxEventsPerGroup`
 * in config/limits.json, so a file never holds more events than a group may store.
 */
export const MAX_EXPORT_EVENTS = 100_000;

/**
 * Most replay events that the client writes to the outbox in one step when it imports a JSON file.
 * The sync engine then sends them in pushes of at most `MAX_PUSH_EVENTS`.
 */
export const IMPORT_QUEUE_CHUNK = 2_000;

/*
 * Receipt scan (D20). Shape limits are fixed here. The defaults of the operator limits are
 * the values of the optional `scan` section of config/limits.json, which a test keeps in step.
 */

/**
 * Most items that the model output may hold and still be read. A guard on the size of the parse,
 * above `SCAN_MAX_ITEMS`. A longer list is a bad output, not a long receipt.
 */
export const SCAN_MAX_MODEL_ITEMS = 500;

/** Most items in a scan draft. Same as `MAX_RECEIPT_ITEMS`. The rest are dropped with a warning. */
export const SCAN_MAX_ITEMS = MAX_RECEIPT_ITEMS;

/** Largest length of a text in the model output (item name, currency guess), before cleaning. */
export const SCAN_MAX_MODEL_TEXT_LENGTH = 1_000;

/** Most rows of the tax summary in the model output. Rows over `MAX_RECEIPT_TAX_GROUPS` are dropped. */
export const SCAN_MAX_MODEL_TAX_ROWS = 16;

/** Largest length of a tax code or a tax rate written as text in the model output. */
export const SCAN_MAX_MODEL_CODE_LENGTH = 16;

/** Largest printed item count that a draft keeps ("Total number of items sold"). */
export const SCAN_MAX_ITEM_COUNT = 99_999;

/** Largest length of an amount written as text in the model output. */
export const SCAN_MAX_AMOUNT_TEXT_LENGTH = 32;

/**
 * Largest quantity of one item in a draft. With an amount of at most `MAX_MINOR_AMOUNT`, a unit
 * price times this quantity stays an exact integer in a double.
 */
export const SCAN_MAX_QUANTITY = 99;

/** Most warnings in a scan draft. The API cuts a longer list. */
export const SCAN_MAX_WARNINGS = 1_000;

/** Length of a scan job ID: 16 random bytes in base64url. */
export const SCAN_JOB_ID_LENGTH = 22;

/**
 * Most bytes that the API reads from the response of the scan provider. A receipt answer is a few
 * kilobytes. A longer body is cancelled and the job fails.
 */
export const SCAN_MAX_RESPONSE_BYTES = 262_144;

/** Largest allowed `scan.maxImageBytes`: below the 3 MB body limit of the Caddyfile. */
export const MAX_SCAN_IMAGE_BYTES = 3_000_000;

/** Largest allowed `scan.maxImageSide`. */
export const MAX_SCAN_IMAGE_SIDE = 16_384;

/** Largest allowed `scan.maxImagePixels` (50 megapixels). */
export const MAX_SCAN_IMAGE_PIXELS = 50_000_000;

/** Defaults of the `scan` section of config/limits.json. */
export const DEFAULT_SCAN_PER_GROUP_PER_DAY = 20;
export const DEFAULT_SCAN_PER_IP_MAX = 20;
export const DEFAULT_SCAN_PER_IP_WINDOW_SECONDS = 3_600;
/** Same as `MAX_ATTACHMENT_BYTES`: the web app resizes a photo to this size before it uploads. */
export const DEFAULT_SCAN_MAX_IMAGE_BYTES = 2_097_152;
export const DEFAULT_SCAN_MAX_IMAGE_SIDE = 4_096;
export const DEFAULT_SCAN_MAX_IMAGE_PIXELS = 8_000_000;
export const DEFAULT_SCAN_MAX_IN_FLIGHT = 4;
export const DEFAULT_SCAN_MAX_IN_FLIGHT_PER_IP = 1;
export const DEFAULT_SCAN_BODY_DEADLINE_SECONDS = 20;
export const DEFAULT_SCAN_BUSY_RETRY_SECONDS = 5;
export const DEFAULT_SCAN_QUEUE_RETRY_SECONDS = 15;
export const DEFAULT_SCAN_JOB_TTL_SECONDS = 600;
export const DEFAULT_SCAN_MAX_RETAINED_JOBS = 200;
/** Jobs that wait or run for each client IP key, and for each group (M5 review, U2). */
export const DEFAULT_SCAN_MAX_ACTIVE_JOBS_PER_IP = 1;
export const DEFAULT_SCAN_MAX_ACTIVE_JOBS_PER_GROUP = 2;

/** Largest allowed values of the `scan` section, against a typing mistake. */
export const MAX_SCAN_PER_GROUP_PER_DAY = 10_000;
export const MAX_SCAN_RETRY_SECONDS = 3_600;
export const MIN_SCAN_JOB_TTL_SECONDS = 30;
export const MAX_SCAN_JOB_TTL_SECONDS = 3_600;
export const MAX_SCAN_RETAINED_JOBS = 10_000;
export const MAX_SCAN_ACTIVE_JOBS = 100;

/**
 * Most photos of one receipt in one server scan job. The same number as the on-device stitch
 * (`SCAN_MAX_PHOTOS` in apps/web/src/features/scan/constants.ts). A provider may take fewer.
 * `scan.maxPhotos` in config/limits.json may lower it.
 */
export const SCAN_MAX_PHOTOS = 12;

/**
 * Largest allowed `scan.maxTotalImageBytes`, the sum of the photos of one job. Base64 adds a third,
 * so 12 photos of this total stay below the 32 MB request limit of the hosted provider. Caddy
 * takes a scan upload up to 21 MB (config/Caddyfile).
 */
export const MAX_SCAN_TOTAL_IMAGE_BYTES = 20_000_000;

/** Bytes of a multipart upload beyond its photos: boundaries and part headers. */
export const SCAN_MULTIPART_OVERHEAD_BYTES = 65_536;

/**
 * Longest side of a photo that the hosted provider takes. A larger `scan.maxImageSide` stops the
 * API at start when that provider is on.
 */
export const SCAN_HOSTED_MAX_IMAGE_SIDE = 8_000;

/** Default of `scan.maxTotalImageBytes`. */
export const DEFAULT_SCAN_MAX_TOTAL_IMAGE_BYTES = 12_000_000;

/**
 * Photos sent to the scan provider for each client IP key and for each group in one window
 * (`scan.apiImagesPerIp`, `scan.apiImagesPerGroup`). The provider bills each photo. A job takes
 * one token for each of its photos.
 */
export const DEFAULT_SCAN_API_IMAGES_PER_IP_MAX = 60;
export const DEFAULT_SCAN_API_IMAGES_PER_GROUP_MAX = 120;
export const DEFAULT_SCAN_API_IMAGES_WINDOW_SECONDS = 3_600;

/*
 * Receipt text parser (on-device scan, D33). The OCR text of a photo is untrusted: it can be the
 * text of anything. These caps bound the work of `parseReceiptText` in packages/core, so its time
 * stays linear in the input and small for any input.
 */

/** Most OCR lines read. The rest are dropped with the warning `input_truncated`. */
export const SCAN_TEXT_MAX_LINES = 1_000;

/** Most characters kept of one OCR line. A receipt row is far shorter. The rest is cut. */
export const SCAN_TEXT_MAX_LINE_LENGTH = 256;

/** Most characters of plain text read before it is split into lines. The rest is dropped. */
export const SCAN_TEXT_MAX_CHARS = 200_000;

/** A line with an OCR confidence (0 to 100) below this value gets the warning `low_confidence`. */
export const SCAN_TEXT_LOW_CONFIDENCE = 60;
