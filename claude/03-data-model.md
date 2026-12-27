# 03 Data model

> Part of the developer docs, which describe how Balance is built. Start with the [developer guide](../docs/guide/developer-guide.md). To use the app, read the [user guide](../docs/guide/README.md).

This document defines the server tables, the events, and the invariants. Terms are in the glossary of [00 Decisions](00-decisions.md).
Related: [02 Architecture](02-architecture.md), [04 Algorithms](04-algorithms.md), [06 Privacy](06-privacy.md).

## 1. Rules

| Rule | Value | Decision |
|---|---|---|
| Source of state | The `events` table. Members, expenses, settlements, and the other entities exist only as events. The API and the device fold them in memory. The other server tables hold access, worker, and file data. | D04 |
| Money | `bigint` minor units plus `char(3)` ISO 4217 code. | D09 |
| Rates | Decimal string everywhere: `text` on the server and in events. Up to 10 significant digits, so a fixed scale column would round small rates. Never a float. | D09, D11 |
| IDs | UUIDv7 for events and entities. Clients make them. | D06 |
| Deletion | Entities get `deleted = true`. Rows are not removed. Members are never deleted. Only a whole group is removed: by a member (D27) or after 24 months with no member activity (O3). Then every row and file of the group goes, and a tombstone stays. | D05, D14, D27, O3 |
| Time | Dates for expenses are local calendar dates of the group time zone. Timestamps are UTC. | D15, D18 |

## 2. Server tables

There are ten group tables (migrations `0000` to `0010` in `apps/api/drizzle`), eleven account tables (migration `0011`, D52), and two notification tables (migration `0017`, D61: `push_subscriptions`, one row for each group and device, and `push_keys`). The rules for a schema change are in the [developer guide](../docs/guide/developer-guide.md#9-changing-the-database-schema). No table holds members, expenses, or settlements. Their fields are in the event catalogue (section 4).

```mermaid
erDiagram
  groups ||--o{ events : logs
  groups ||--o{ devices : sees
  groups ||--o{ pin_grants : unlocks
  groups ||--o{ recurring_bills : schedules
  groups ||--o{ recurring_occurrences : posted
  groups ||--o{ attachment_objects : stores

  groups {
    uuid id PK
    bytea token_hash UK "SHA-256 of token"
    text name "name at creation"
    text base_currency "ISO code, 3 capitals"
    text time_zone "IANA name"
    text pin_hash "scrypt with salt, nullable"
    bigint head_seq
    bigint storage_bytes
    timestamptz created_at
    timestamptz last_activity_at "last member event or Keep group"
    timestamptz retention_warned_at "nullable, start of the warning on record"
    timestamptz deleted_at "nullable, delete mark (step 1)"
    bool demo "public demo group (D36)"
  }
  demo_group {
    smallint id PK "always 1"
    uuid group_id "the current demo group"
    text token "in clear, public on purpose"
    timestamptz reset_at
    timestamptz next_reset_at
  }
  deleted_groups {
    bytea group_id_hash PK "SHA-256 of the group ID"
    bytea token_hash UK "SHA-256 of the last token"
  }
  events {
    uuid id PK
    uuid group_id FK
    bigint seq "unique with group_id"
    text type
    text entity_type
    uuid entity_id
    int base_version
    int entity_version
    text author_kind "member or system"
    uuid author_member_id "nullable"
    text device_id
    uuid batch_id "nullable"
    timestamptz client_ts
    timestamptz server_ts
    bool conflict
    int schema_version
    jsonb payload
    bytea payload_hash
  }
  devices {
    uuid group_id PK, FK
    text device_id PK
    uuid last_member_id
    date first_seen
    date last_seen
  }
  pin_grants {
    uuid group_id PK, FK
    bytea grant_hash PK "SHA-256 of grant"
    text device_id "information only"
    date created_on
    bigint id "order only, oldest first"
  }
  recurring_bills {
    uuid group_id PK, FK
    uuid id PK
    date next_due "nullable"
    bool paused
    bool deleted
  }
  recurring_occurrences {
    uuid group_id PK, FK
    uuid recurring_bill_id PK
    date occurrence_date PK
    uuid expense_id
    uuid event_id
  }
  attachment_objects {
    uuid group_id PK
    uuid attachment_id PK
    int bytes "1 to 2 MiB"
    bytea sha256
    text mime "image/webp or image/jpeg"
    int width "1 to 12000, shorter side 1600, 10.24 MP"
    int height "1 to 12000, shorter side 1600, 10.24 MP"
    timestamptz created_at
    timestamptz removed_at "null unless removed"
  }
  fx_rates {
    date date PK
    text base PK
    text quote PK
    text rate "decimal string as published"
    text source "frankfurter-ecb or frankfurter-blend"
    timestamptz fetched_at
  }
```

`deleted_groups` and `fx_rates` belong to no group. `demo_group` points at one group, with no foreign key: the purge of that group deletes the row.

| Index or constraint | Purpose |
|---|---|
| `events (group_id, seq)` unique | Ordered pull by cursor |
| `events (id)` primary key | Idempotent push (D06) |
| `events (group_id, entity_type, entity_id, seq)` | Entity history and rollback |
| `events (group_id, batch_id)` | Batch rollback |
| `groups (token_hash)` unique | Auth lookup (D01) |
| `pin_grants (group_id, grant_hash)` primary key | Grant lookup. An unlock adds its own grant and never replaces another device's grant. |
| `pin_grants (group_id, id)` | Drop the oldest grant at `maxPinGrantsPerGroup` |
| `push_subscriptions (group_id, endpoint_hash)` primary key | One subscription for each device in a group. Subscribing again replaces it. |
| `push_subscriptions (group_id, id)` | Drop the oldest device over the limit |
| `attachment_objects (group_id, attachment_id)` primary key | One file for each attachment ID in a group. The upload is idempotent by this key. Quota sums the rows of a group. |
| `attachment_objects (created_at)` | Garbage collection of orphan files |
| `attachment_objects (removed_at)`, partial: not null | Garbage collection of removed files |
| `recurring_bills (next_due)` where not paused and not deleted | Worker due query |
| `groups (last_activity_at)` where `deleted_at` is null | Retention query of the worker (O3) |
| `groups (deleted_at)` where `deleted_at` is not null | Purges a crash left, for the worker |
| `deleted_groups (group_id_hash)` primary key, `(token_hash)` unique | 410 for the last token. No new group with a deleted ID or with that last token, and no link rotation to it (409). The insert names `group_id_hash` as its conflict target. |
| `recurring_occurrences (group_id, recurring_bill_id, occurrence_date)` primary key | I13 on the server: one expense for each bill and run date (D18) |

The server keeps only the worker columns of `recurring_bills`: `group_id`, `id` (primary key together), `next_due`, `paused`, `deleted`. The bill itself is in the log and the folded state. The append path writes the row whenever a bill record changes, in the same transaction as the event. `next_due` is never later than the first run not posted yet. Null means nothing to post: paused, deleted, or ended. `recurring_occurrences` holds one row for each stored `expense.created` with a bill and run date. The append path refuses a second one (I13). Its latest date for a bill is the last posted run. Worker posts do not change `groups.last_activity_at`, so a bill cannot keep an abandoned group alive (O3).

`devices` stores dates only, not times or user agents. See [06 Privacy](06-privacy.md).

Group delete and retention. The columns and the table below serve D27 and O3. See section 10 of [02 Architecture](02-architecture.md) for the order of the purge.

| Column or table | Written by | Meaning |
|---|---|---|
| `groups.last_activity_at` | Append path, "Keep group" | Time of the last accepted event with `author_kind = member`, or of "Keep group". Worker posts, reads, and rejected pushes never move it. |
| `groups.retention_warned_at` | Worker | The first tick that saw the group in the warning period. Cleared by member activity, and by the worker when it lies in the future (a clock that ran ahead). The worker deletes only when it is at least `warningDays` old. |
| `groups.deleted_at` | Member delete, worker | Delete mark. Every route answers 410 from this commit on. The row goes in the last purge step. |
| `deleted_groups` | Same transaction as the mark | Tombstone. Two hashes only: no name, no date, no content. Kept for good, so the ID and the last token cannot come back and late requests get 410. A group made before the M4 security review fixes may hold the last token of an older deleted group; its tombstone then keeps a stand-in token hash, and the older tombstone still answers 410 for that token. |

Public demo group (D36). The column and the table below exist for `DEMO_GROUP=on`. See section 5.9 of [02 Architecture](02-architecture.md).

| Column or table | Written by | Meaning |
|---|---|---|
| `groups.demo` | Demo reset | True for a demo group. Such a group is outside the group cap and retention, has the smaller demo quota, and refuses uploads, the server scan, PIN and link changes, delete, imports, and payment handles. |
| `demo_group` | Demo reset, operator tool | At most one row: the current demo group, its token in clear (the start page hands it out), when it was made, and when the worker replaces it. The only group token stored in clear (D01 holds for every other group). Removed by `balance-admin demo remove` and by the purge of the group it names. |

Accounts (D52). These tables exist for optional accounts. They hold no email, no password, and no name. Each secret is stored only as a hash.

| Table | Written by | Meaning |
|---|---|---|
| `accounts` | Create account, recovery | One person. A random ID, the SHA-256 of the recovery code, and the day it was made. |
| `account_passkeys` | Create account, add passkey | The public key and credential ID of each passkey, its label, its signature counter, and two dates. At most 20. |
| `account_sessions` | Sign in, pairing, recovery | The SHA-256 of each device session and its day. At most 20; the oldest goes first. |
| `account_challenges` | Passkey options, pairing | One-use passkey challenges and pairing code hashes. Each lives 5 minutes. |
| `account_device_codes` | New device, approve, claim | The SHA-256 of a device code and of its secret, the label of the new device, and the approving account. It lives 5 minutes, and the claim deletes it. |
| `member_links` | Link, claim, unlink, reset, account delete | Which account owns which member of a group. One member for each account in a group. |
| `group_admins` | First link, add admin, leave | The admins of a group. Each is a linked member. |
| `member_claims` | Claim link | The SHA-256 of a one-use claim code for one free member. It lives 7 days. |
| `member_resets`, `member_reset_votes` | Reset, vote, cancel, worker | A reset in progress, the votes needed, and who voted. The worker finishes a due reset. |
| `group_security_log` | Every action above | Day, kind, member, and acting member. No account ID. Every link holder can read the newest 100. |

The group tables of this list cascade with the group, and the purge deletes them too. `member_links` cascades with the account. An account and its passkeys stay when a group is deleted.

Every group table has a foreign key to `groups` with `on delete cascade`. The purge still deletes each table by `group_id` in one transaction first. The events trigger allows a delete only for the group named in `balance.purge_group_id`.

`attachment_objects` is the ledger of attachment files in object storage. It has no object key: the key is always `<group_id>/<attachment_id>`. The upload writes the row first and the object second. It deletes the row again if the object cannot be stored. The device keeps its own `attachments` store (section 6). The server keeps no owner and no state. The event log says which expense owns a file (`attachment.added`). A file with no such event after 24 hours is an orphan, and the worker deletes it. `removed_at` is set while the attachment is removed (an `attachment.removed`, or a rollback to a removed version) and cleared by a rollback that brings it back. A removed file is not served, and the worker deletes it 30 days after `removed_at`. `created_at` is a full timestamp, so the grace time can count hours. It is never sent to a client. The row cascades with the group. The objects go by the prefix `<group_id>/`.

## 3. Event envelope

| Field | Type | Set by | Meaning |
|---|---|---|---|
| `id` | UUIDv7 | Client | Event ID. Idempotency key. |
| `group_id` | UUID | Server | From the token hash. Client value must match. |
| `seq` | bigint | Server | Gap-free order in the group. Starts at 1. |
| `type` | text | Client | Event type from the catalogue. |
| `entity_type` | text | Client | `group`, `member`, `expense`, `settlement`, `preset`, `recurring`, `category`, `attachment`, `batch`, `budget`, `comment`, `item_name`. |
| `entity_id` | UUID | Client | Entity that the event changes. |
| `base_version` | int | Client | Entity version the author saw. 0 for create. |
| `entity_version` | int | Server | New entity version. Current version plus 1. |
| `conflict` | bool | Server | True when `base_version` differs from the current version (D07). |
| `author_kind` | text | Client or worker | `member` or `system`. |
| `author_member_id` | UUID | Client | Selected member (D02). Null for `system`. |
| `device_id` | text | Client | Random device ID. `system` for the worker. |
| `batch_id` | UUID | Client | Import batch. Null otherwise. |
| `client_ts` | timestamptz | Client | Device clock. Display only. Never used for order. |
| `server_ts` | timestamptz | Server | Time of append. |
| `schema_version` | int | Client | Payload schema version for upcasting. |
| `payload` | object | Client | Type-specific fields. Validated by `packages/schema`. |

Server-set fields are written once at insert. After that, no field changes.

## 4. Event catalogue

Entity events carry the full new state, not a patch. This makes last writer wins (D07) and rollback simple.

| Event type | Payload fields | Feature |
|---|---|---|
| `group.created` | name, base_currency, time_zone | F01 |
| `group.updated` | name, time_zone, optional pay_reminders (D63; absent keeps the choice) | F01 |
| `member.added` | name, periods[], payment_handles[] | F01, F06 |
| `member.updated` | name, payment_handles[] | F01, F11 |
| `member.period_changed` | periods[] (join_date, leave_date) | F06 |
| `member.archived` | reason (`import_rollback` or `manual`) | F06, F13 |
| `member.restored` | none | F06 |
| `expense.created` | title, expense_date, category_id, amount, currency, rate, rate_source, rate_date (optional), base_amount, payers[], split {method, inputs}, shares[], items[], preset_id, recurring_bill_id, occurrence_date, note, refund_of (optional), estimate (optional, `true` on a run of a varying bill) | F03, F04, F05, F07, F15 |
| `expense.updated` | Same fields as `expense.created` | F03, F04 |
| `expense.rate_confirmed` | rate, rate_date (optional), base_amount, payer and share base amounts | F04 (D13) |
| `expense.deleted` | none | F08 |
| `expense.restored` | none | F08 |
| `expense.items_assigned` | assignments[] (item_id, member_id, weight; weight 0 removes) | F14 (D21) |
| `settlement.created` | from_member_id, to_member_id, amount, currency, rate, rate_source (optional), rate_date (optional), base_amount, settled_date, method, note | F11, F12 |
| `settlement.updated` | Same fields as `settlement.created` | F12 |
| `settlement.rate_confirmed` | rate, rate_date (optional), base_amount | F04, F12 (D13) |
| `settlement.deleted` | none | F12 |
| `settlement.restored` | none | F12 |
| `preset.created` | name, split {method, inputs} | F07 |
| `preset.updated` | Same fields as `preset.created` | F07 |
| `preset.deleted` | none | F07 |
| `recurring.created` | title, amount, currency, payer_member_id, preset_id or split, category_id, frequency, anchor_date, day_of_month, end_date, pro_rata; optional `steps` (amount, payer, preset or split from a date, oldest first, after the anchor) and `varies` (each run posts an estimate: average of the last 3 real runs) | F05 |
| `recurring.updated` | Same fields as `recurring.created` | F05 |
| `recurring.paused` | none | F05 |
| `recurring.resumed` | resume_from | F05 |
| `recurring.deleted` | none | F05 |
| `category.created` | name, icon, parent_id (optional) | F15 |
| `category.updated` | name, icon, parent_id (optional) | F15 |
| `category.archived` | none | F15 |
| `attachment.added` | owner_type, owner_id, mime, bytes, width, height, sha256 | F09 |
| `attachment.removed` | none | F09 |
| `comment.added` | expense_id, member_id, written_at, text (1 to 2000 characters) | D60 |
| `comment.removed` | none | D60 |
| `budget.set` | category_id (null for the whole group), amount | F15 |
| `budget.cleared` | none | F15 |
| `item_name.set` | printed_name, name | F14 (D65) |
| `item_name.cleared` | none | F14 (D65) |
| `import.committed` | source (`splitwise` or `settleup`), file_sha256, event_count | F13 |
| `entity.rolled_back` | target_event_id | F08 (D05) |
| `batch.rolled_back` | target_batch_id | F08, F13 |

| Semantic rule | Value |
|---|---|
| `expense.updated` on a deleted expense | Fields change. `deleted` stays true. Conflict flag is set. |
| `expense.rate_confirmed` | Applies only when `rate_source` is `provisional` and `base_version` is the current version of the expense. Otherwise no change (a stale confirmation). It does not raise a conflict. Original amounts never change. The new `rate_date` replaces the old one (none in the event removes it). |
| `expense.items_assigned` | Tap-to-assign rows for an item split. Each row sets the weight of one member on the line with that `item_id` (0 removes, a new member goes last). Last writer wins for each line and member, by seq, so taps from several phones merge. It never raises a conflict. Rows for a line that no longer exists, or on an expense without an item split, change nothing; the version still moves. The fold derives the shares and the display rows; amount, payers, rate, and base amount never change. On a deleted expense the lines change and `deleted` stays true. 1 to 400 rows (`MAX_ITEM_ASSIGNMENTS_PER_EVENT`), each pair once. Every member must be a group member (I06). See 04 Algorithms 3.8. |
| Item split line | `price` may be negative (a discount line). `quantity` (1 to 9,999) is optional and for display. `assignees` may be empty: the expense is then an open receipt (I21). `service` on the item inputs is optional; absent means 0. Old events stay valid. |
| Item split tax data | Optional, so old events stay valid and fold as before. A line may carry `tax_code` (1 to 4 upper-case letters or digits) and `coupon` (display only, already taken off `price`). The inputs may carry `tax_groups`: at most 8 (`MAX_RECEIPT_TAX_GROUPS`), each `{ code, rate?, amount }`, each code once. `amount` is the tax of the lines with that code, in minor units. `rate` is a percent text such as `20` or `8.875`, for display. `tax` stays the whole tax. See section 4c and 04 Algorithms 3.11. |
| Item split service split (I26) | Optional, so old events stay valid and fold as before. `service_split` says how `service` is shared: `{ mode: 'proportional' }`, `{ mode: 'equal' }`, or `{ mode: 'member', member_id }`. Absent means `proportional`. The schema is strict: no other mode and no other key. The member must be a group member (I06). The app writes the field only with a service above 0 and a rule other than `proportional`. Edits keep it. A JSON export keeps it, and a restore maps its member ID like every other one. See 04 Algorithms 3.16. |
| Item split named fees (I26) | Optional `fees`: 1 to `MAX_RECEIPT_FEES` (5) entries of `{ name?, amount, split }`. `name` follows the line label rule, `amount` is above 0, and `split` is a service split as above (required). A receipt with `fees` has no `service` above 0 and no `service_split`; old events with the single service stay valid and fold as before. A `member` payer must be a group member (I06). See 04 Algorithms 3.16. |
| Item split receipt pictures and positions (I24) | Optional, so old events stay valid and fold as before. `receipt_pictures` lists the kept processed strips of a scanned receipt in receipt order: `attachment_id` (an attachment of the expense) and `top` (where the strip starts in the joined view, in ten-thousandths of the picture width, 0 to 1,000,000). At most 5 (`MAX_RECEIPT_PICTURES`), each attachment once. A line may carry `position`: `picture` (an index into `receipt_pictures`), `box`, and an optional `coupon` box. A line combined from an item printed on several places (Scan into Items) also carries `positions`: every place in receipt order, at least 2, each naming a picture the same way; `position` is the first of them, for apps that show one. A box is `x0`, `y0`, `x1`, `y1` in whole ten-thousandths of the picture (0 to 10,000, `RECEIPT_BOX_SCALE`), with `x0 < x1` and `y0 < y1`. Display only: a position never changes money, shares, or balances. Tap-to-assign and edits keep the position of each line that stays. A strip whose attachment is missing or removed shows no peek. The positions that name it stay in the event: the simpler rule, and a rollback of the removal brings the peek back. A JSON export keeps these fields. A restore from that file drops them, since the photos are not in the file. CSV, print, and the activity log do not show them. |
| Recurring steps and estimates (16 Dec) | Optional `steps` and `varies` on a recurring bill, optional `estimate` on an expense, so old events stay valid with the same `schema_version`. A step replaces the bill's amount, payer and split from its `from` date on; steps start after the anchor date, oldest first, one per date, at most `MAX_RECURRING_STEPS`; the fold checks the members and preset of every step like the bill's own. A varying bill posts each run with `estimate: true` and the average (rounded) of up to 3 earlier real runs (not deleted, not estimates), or the amount in force when there are none; an exact split is scaled to it by largest remainder. An estimate counts in balances like any expense. Saving the expense without the flag marks the real bill as put in. Only a run of a recurring bill can carry it. |
| Linked refund (I29, D39) | Optional `refund_of`, so old events stay valid and fold as before, with the same `schema_version`. It names the expense that a refund gives money back for. The schema is strict: an expense ID, only with an amount below 0 and no recurring bill. It is set by `expense.created` and never changes: an update must carry the same value, and an expense without it never gets one. The fold keeps an index of refund IDs for each original (`refunds` in the state); it never shrinks. A JSON export keeps the field, and a restore maps its ID like every other one. A refund entered on its own (a negative amount with no link) folds as before. See 04 Algorithms 2.7. |
| Open receipt (I21) | An item split with a line that has no member, or a member whose item subtotal or share is below 0. Its shares equal its payer lines, so it adds 0 to every balance and summaries skip it. It counts as soon as every line has a member. |
| `settlement.rate_confirmed` | Same rule as `expense.rate_confirmed`, with the settled date. A settlement without `rate_source` (events from before rate dates existed) is never replaced. |
| Confirmation rate date (RATE_DATE_IN_WINDOW) | A confirmation that applies and has a `rate_date` must name the entry date or a day up to 7 days before it (`MAX_RATE_LOOKBACK_DAYS`). Core rejects it otherwise. |
| `rate_date` | Published date of the provider rate used: the expense or settled date, or the latest earlier published day (D12). Absent for a manual rate and in events from before rate dates existed. Optional, so old events stay valid. |
| Settlement rate | A settlement in another currency follows the expense rule (BASE_MATCHES_RATE): `base_amount = convertMinor(amount, rate)`. In the base currency the rate is 1. |
| `recurring` posts | Worker writes `expense.created` with `author_kind = system`. |
| Import batch | Batch events may come in several pushes, mixed with other events. `import.committed` comes last. Rules below and in section 5b. |
| Batch visibility | The projection ignores a batch without `import.committed`: balances, summaries, the member list, CSV and print exports all read the projection. The events are stored and counted in the group quota. |
| Batch commit count | `event_count` of `import.committed` must equal the stored events of the batch. Otherwise core refuses the commit (`BATCH_INVALID`), so a part of a batch never becomes visible. |
| Batch content | Create events only: `member.added`, `expense.created`, `settlement.created`, the other `*.created`, `attachment.added` and `comment.added`. Never `group.created`, an update, a rate confirmation, or a rollback (`BATCH_INVALID`). |
| Batch sender | Every batch event and the commit have the author and device of the first batch event (`BATCH_INVALID`). |
| Batch closed | After its commit, or after a `batch.rolled_back`, a batch takes no event (`BATCH_INVALID`). A second `import.committed` with the same ID is `ENTITY_EXISTS`. A batch ID is never used again. |
| Batch size | At most `MAX_IMPORT_BATCH_EVENTS` (10,200) events, commit not counted (`BATCH_SIZE_LIMIT`, core). At most `quota.maxBatchBytes` (default 32 MiB) counted bytes (`BATCH_SIZE_LIMIT`, API). |
| Open batches | At most `quota.maxOpenBatchesPerGroup` (default 2) batches of a group wait for a commit at once (`BATCH_OPEN_LIMIT`, API). A batch whose newest event is older than `quota.openBatchMaxAgeDays` (default 7) does not count. It can still commit or be closed. |
| Who closes an open batch | Any member, on any device, with `batch.rolled_back`. Same trust as a rollback of a committed batch: any link holder can undo any change, and the log shows who did it. |
| Custom category | `category.created` adds one. `category.updated` renames it, changes the icon, or moves it (re-parent). `category.archived` takes it out of the pickers. Expenses keep an archived category, and summaries and the activity log still show its name. A new custom category cannot use the ID of a default category (I25). |
| Sub-category (D37, I27) | `parent_id` names a top-level category of the group, default or custom. Absent means top-level, as in events written before the field existed; `schema_version` stays 1. An unknown parent is `UNKNOWN_REFERENCE`. Itself as parent, a parent that is a sub-category, and a category with sub-categories (archived ones too) that would get a parent are `INVARIANT_VIOLATION` I27. The same check runs for a rollback of a category. An archived parent is allowed, so offline edits still fold; the screens offer only live parents. |
| Re-parent | `category.updated` with another `parent_id` moves a sub-category to another top-level parent, and without one makes it top-level. A top-level category with no sub-categories may become a sub-category. Expenses keep the category ID, so they move with it, and summaries and budgets follow at once. |
| Archive a parent | Its sub-categories leave the pickers too, but keep their own state: old expenses still show "Parent › Sub", and the categories screen lists them with the archived ones. Archiving a sub-category hides only it. |
| `budget.set` | The monthly budget of the group (`category_id` null) or of one category, default or custom. `amount` is in minor units of the base currency, above 0. It applies to every calendar month. The first `budget.set` of a scope creates the budget at version 1. A later one replaces the amount and clears the tombstone. Last writer wins (D07). |
| Budget entity ID | Derived from the group ID and the scope (core `budgetEntityId`), so two devices that set the same budget offline write to one entity. The second first set gets version 2 and the conflict flag. A group restored from a JSON export keeps its mapped IDs, so a device uses the budget the state already has for the scope (`budgetIdFor`). |
| `budget.cleared` | Sets the tombstone `cleared`. The scope has no budget until the next `budget.set`. A rollback can bring the amount back. |
| Budget scope (I22) | One budget entity for each scope. The scope of a budget never changes. A custom category scope must exist (`UNKNOWN_REFERENCE`); an archived one is allowed. A batch cannot hold a budget event (`BATCH_INVALID`). |
| `item_name.set` | The group's readable `name` for what a receipt prints (`printed_name`). A later one replaces the name and clears the tombstone, last writer wins (D07). The ID is derived from the group ID and the printed name in capitals without spaces (core `itemNameIdFor`), so two offline devices that name one item write to one entity. A restored group keeps its mapped IDs. |
| `item_name.cleared` | Sets the tombstone `cleared`. Saved expenses keep the name. |
| `items[].printed_name` | Optional. What the receipt prints, when `label` is a readable name for it. |
| `entity.rolled_back` | Entity state becomes the state after `target_event_id`. Version increments. |
| `batch.rolled_back` | Entities created in the batch become deleted. Members from the batch become archived (D14). |
| `batch.rolled_back` of an open batch | Closes the batch (an abandoned import). Its stored events never apply. The batch record gets version 1, `data` null, no entities. Send it with `base_version` 0. |
| Rollback of a rollback | Allowed. It is an ordinary `entity.rolled_back`. |
| Rollback to a `*.created` event | Allowed. The entity returns to its first version. To remove an entity, use delete. |

### 4a. Payment handles (F11, D22)

A handle is stored in `payment_handles` of `member.added` and `member.updated`. It is group data: every member can read it (see [06 Privacy](06-privacy.md)).

| Provider | Stored value | Pattern (whole value) | Currencies | Result |
|---|---|---|---|---|
| `monzo` | Monzo.me name | Letters, digits, `_`, `-`. 2 to 40 characters | GBP | Link with amount and note |
| `revolut` | Revolut.me tag | Letters, digits, `.`, `_`, `-`. 2 to 40 characters | 16 listed codes | Link with amount (minor units) |
| `paypal` | PayPal.me name | Letters and digits. 1 to 20 characters | 24 listed codes | Link with amount and code |
| `venmo` | Venmo username | Letters, digits, `_`, `-`. 4 to 30 characters | USD | Link with amount and note |
| `iban` | IBAN, compact, upper case | IBAN shape and check digits | Any | Copy text. EPC QR text for EUR |
| `bank` | Free bank details, one line | Letters, digits, spaces, `. , : / # ( ) + -` | Any | Copy text |

The tables are in `packages/core/src/payment.ts`. A member types a name only. A pasted link is refused.

### 4b. Receipt assignment (F14, D21)

```mermaid
stateDiagram-v2
  [*] --> Open: expense.created, a line has no member
  [*] --> Counted: expense.created, every line has a member
  Open --> Open: items_assigned, a line still has no member
  Open --> Counted: items_assigned gives the last line a member
  Counted --> Counted: items_assigned keeps every line assigned
  Counted --> Open: items_assigned removes the last member of a line
  Open --> Counted: expense.updated with every line assigned
  Counted --> Open: expense.updated with an open line
```

| State | Shares | Balances | Summaries |
|---|---|---|---|
| Open (I21) | The payer lines | 0 for every member | Left out |
| Counted (I18) | Item split shares (04 Algorithms 3) | Counted | Counted |

The state is not stored. The fold derives it from the lines on every event, so it cannot disagree with them.

### 4c. Receipt tax groups (F14)

Example payload part of a receipt with prices before VAT:

| Field | Value |
|---|---|
| `items[0]` | `{ item_id, price: 449, coupon: 450, tax_code: "Z", assignees }` |
| `items[1]` | `{ item_id, price: 999, tax_code: "A", assignees }` |
| `tax` | 200 |
| `tax_included` | false |
| `tax_groups` | `[{ code: "A", rate: "20", amount: 200 }, { code: "Z", rate: "0", amount: 0 }]` |

| Rule | Value |
|---|---|
| Truth | The group `amount` as printed. The fold never computes tax from a rate. |
| Line tax | The group amount over the lines with its code, by price (largest remainder). It follows the line assignees. |
| Untyped tax | `tax` minus the group amounts. Spread over the subtotals of lines with no code (all lines when those have no value). |
| No groups | Every line is untyped: the fold gives exactly the result of an old event. |
| Errors | `ITEM_TAX_GROUP_DUPLICATE`, `ITEM_TAX_CODE_UNKNOWN`, `ITEM_TAX_GROUPS_EXCEED_TAX`, `ITEM_TAX_GROUP_EMPTY`. The fold refuses the event (`INVARIANT_VIOLATION`), open or not. |
| Display rows | `items[]` keeps one `tax` row with the whole tax. Groups are read from the split. |

## 5. Log to projection

```mermaid
flowchart LR
  push["Pushed events"] --> val["Validate<br/>schema and core invariants"]
  val --> append[("events<br/>append only, seq")]
  append --> red["core reducer<br/>fold by seq"]
  red --> ent["Entity projections<br/>expenses, settlements, members,<br/>presets, recurring_bills"]
  ent --> bal["core balances<br/>and transfers"]
  bal --> ui["UI and export"]
  append -.->|"rebuild from seq 1"| red
```

### 5a. Rollback of one entity

```mermaid
flowchart TB
  e1["seq 10: expense.created E, v1"] --> e2["seq 14: expense.updated E, v2"]
  e2 --> e3["seq 20: expense.deleted E, v3"]
  e3 --> rb["seq 25: entity.rolled_back E, target seq 14"]
  rb --> r["Reducer replays E up to seq 14"]
  r --> s["E state equals v2 state, version v4, deleted false"]
```

### 5b. Import batch over several pushes

```mermaid
sequenceDiagram
  participant W as Wizard device
  participant Other as Other device
  participant S as Server append path
  participant C as Core fold
  W->>S: push 1: 200 batch events
  S->>C: stage each event (hidden)
  Note over C: checks: create only, same author and device, size, batch not closed
  S->>S: open batches of the group at most maxOpenBatchesPerGroup, batch bytes at most maxBatchBytes
  Other->>S: other members push as usual
  W->>S: push 2: last batch events and import.committed
  S->>S: take event_count units from the commit budgets, before any database work
  S->>C: commit checks: event_count equals staged events, same sender
  S->>S: take the byte units on top, then apply
  C->>C: apply staged events in order. Batch is visible.
```

Import commit work (M4 security review, T1). Staged events are checked when they arrive only for type, sender, count, and bytes. The full checks run at the commit, for all staged events in one push. These bounds keep a commit that fails late from blocking the API.

| Bound | Value | Over it |
|---|---|---|
| Commit work units | One for each staged event, or one for each 4096 counted bytes when that is more, at most 10,200 | |
| `rate.batchCommitEventsPerGroup` | 20,400 units an hour (two of the largest imports) | 429 with `Retry-After`, nothing applied |
| `rate.batchCommitEventsPerIp` | 40,800 units an hour | 429 with `Retry-After`, nothing applied |
| Charge order | `event_count` of every commit in a push before the transaction, the byte part just before the commit applies | A stored repeat of a commit gets its units back |
| Commits in one push | More units than the smaller budget holds | 413 `batch_too_large`: the client splits the push |

Receipt work (M5 security review, U1). The fold derives the whole receipt for each `expense.items_assigned`, so the cost follows the receipt, not the event.

| Bound | Value | Over it |
|---|---|---|
| Assignee entries of one item split | `MAX_RECEIPT_ASSIGNEE_ENTRIES` = 2,000, summed over all lines | The fold refuses the create, update, or assignment (`RECEIPT_TOO_LARGE`, `INVARIANT_VIOLATION`) |
| `rate.receiptWorkPerGroup` | 40,000 units a minute | 429 with `Retry-After`, nothing applied |
| `rate.receiptWorkPerIp` | 40,000 units a minute | 429 with `Retry-After`, nothing applied |
| Units of one assignment | The assignee entries of its target receipt, at least 1, taken just before it applies | |
| `quota.maxBatchBytes` | 32 MiB counted for each batch. Holds 10,000 rows with about 10 members in each row. | `BATCH_SIZE_LIMIT` on the batch event |
| Refused commit memory | 1,000 entries for each API process. Key: group, batch, group head. Only a failure of a staged event is kept. | The same verdict at once, until the head moves |

| Measured on the development machine | Time |
| --- | --- |
| Largest legal import: 10,200 events, 12 members in each row, 30.3 MiB counted, 10,199 units | About 0.6 s |
| A commit that fails on its last event, at the byte cap | About 1 s |
| A repeat of that commit at the same head | About 4 ms |

| Push code | Status | Meaning | Client action |
|---|---|---|---|
| `BATCH_INVALID` | 422, `invalid` | Wrong count, wrong sender, a closed batch, or an event type a batch cannot hold | Client bug. Close the batch with `batch.rolled_back` and plan again with a new batch ID. |
| `BATCH_SIZE_LIMIT` | 422, `invalid` | The batch has `MAX_IMPORT_BATCH_EVENTS` events already, or this event would take it over `quota.maxBatchBytes` | Tell the member the file is too large for one import. Close the batch with `batch.rolled_back`. |
| `ATTACHMENT_LIMIT` | 422, `invalid` | The expense or settlement of an `attachment.added` already holds 5 photos that are not removed (`MAX_ATTACHMENTS_PER_OWNER`, API rule, not a projection rule) | Tell the member. Remove a photo first. |
| `CATEGORY_LIMIT` | 422, `invalid` | A `category.created`, or a rollback that restores an archived category, would give the group more than 30 custom categories that are not archived, top-level and sub-categories together (`MAX_CUSTOM_CATEGORIES`, API rule, not a projection rule). Default sub-categories do not count. Import batch events are not counted. | Tell the member. Archive a category first. |
| `BATCH_OPEN_LIMIT` | 422, `invalid` | The group has `quota.maxOpenBatchesPerGroup` open batches that are at most `quota.openBatchMaxAgeDays` old | Tell the member. Finish or roll back an open import first. Any member may roll it back. |
| `rate_limited` | 429 | The commit budgets cannot pay for an `import.committed` now | Wait for `Retry-After`, then send the same commit again. |

Abandoned batches are not removed. The events table is immutable by trigger (I01): only a group purge may delete rows. A clean up job would need a second delete path in the trigger. It would also make old logs differ between devices. So the bound is a cap, not a delete. A group has at most `maxOpenBatchesPerGroup` fresh open batches of at most 10,200 events and `maxBatchBytes`. Batches older than `openBatchMaxAgeDays` stop counting, so they never block an import for good. A `batch.rolled_back` from any member closes one. Closed events stay stored and count in the group quota.

### 5c. Rollback of an import batch

```mermaid
flowchart TB
  b["Batch B events seq 30 to 89<br/>members M1 M2, expenses X1 to X50"] --> c["seq 90: import.committed B"]
  c --> later["seq 95: expense.updated X7 by a member"]
  later --> rb["seq 100: batch.rolled_back B"]
  rb --> chk{"Entity edited after the batch?"}
  chk -->|"No"| del["Mark deleted"]
  chk -->|"Yes, X7"| warn["Mark deleted.<br/>UI listed X7 before confirm"]
  rb --> mem["M1 M2 become archived.<br/>Never deleted (D14)"]
```

## 6. Client IndexedDB stores

The device keeps the log and folds it in memory, like the server. Schema version 6 (`apps/web/src/db/store.ts`), stored as IndexedDB version 50: earlier app versions used Dexie, which multiplies by ten, and the same databases open unchanged.

| Store | Key | Indexes | Content |
|---|---|---|---|
| `groups` | group_id | none | Token, grant, name, base currency, selected member ID, cursor seq, link rotation in flight, and `demo` (`resets_at`, `reset_hours`) for the public demo group (D36). On a 410 `group_deleted` the device removes the group from every store, as "Leave group" does. |
| `meta` | key | none | Device ID, active group, app settings, pending link token, `group_deleted_notice` (shows "This group was deleted" once, or "The demo was reset" when its value is `demo`) |
| `events` | id | [group_id+seq], [group_id+entity_id] | Confirmed log |
| `outbox` | id | [group_id+local_order], state | Pending events with state and error |
| `attachments` | id | owner_id, state, group_id | Photo metadata and lifecycle state |
| `blobs` | attachment_id | state, group_id | Local image files, upload queue |
| `fx_rates` | [date+quote] | date | Cached provider rates for offline use (D13). Each row keeps the provider base. Shared by all groups. |
| `conflicts` | event_id | group_id, seen | Conflict notices to show (D07). `seen` is for this device only. It does not sync. |

Version 1 declared six projection stores (`members`, `expenses`, and others) that no code wrote. Version 5 drops them.

## 7. Invariants

| ID | Invariant | Checked by |
|---|---|---|
| I01 | Events are immutable. No update. No delete. | Database grants, API |
| I02 | `seq` is unique and gap-free in a group. | API transaction |
| I03 | Same event ID with a different payload hash is rejected. | API |
| I04 | Shares sum to the expense amount. Base shares sum to the base amount. | core, API, client |
| I05 | Payers sum to the expense amount. | core, API, client |
| I06 | Each share and payer references a member of the same group. | API |
| I07 | Expense amount is not 0. A negative amount is a refund. All payer lines and shares have the sign of the amount. | schema |
| I08 | Settlement amount is greater than 0. From and to members differ. | schema |
| I09 | A member is never deleted. Archive only. `member.restored` brings an archived member back. An archive keeps the balance and the history. An archived member is never active, so defaults and pickers leave them out. | Event catalogue, core |
| I10 | Member periods do not overlap. Leave date is on or after join date. | core |
| I11 | All money is integer minor units with a currency code. | schema |
| I12 | Base amounts use the rate stored on the expense. They never change when new rates arrive. | core (D11) |
| I13 | One expense for each recurring bill and occurrence date. | Unique index, core (claims kept in the projection, never removed) |
| I14 | Item split: items minus discount, plus tax that is not included, plus service (or the named fees), plus tip equal the amount. | core (D21) |
| I15 | Percent split inputs sum to 100. Each weight is 0 or more. The sum of weights is greater than 0. | core |
| I16 | A rollback target belongs to the same entity and group. | API |
| I17 | The sum of all balances in a group is 0. | core property test |
| I18 | The stored shares of an expense equal the shares that its split method and inputs produce. | core |
| I19 | A batch becomes visible only through an `import.committed` whose `event_count` equals its stored events. A batch has one author and one device and takes no event after its commit or rollback. | core |
| I20 | A rate stored as `provider` by a member event equals the final `lockRate` rate of the server table for its date and currency pair (M3 security review, S3). Worker posts lock from the same table. | API, core `checkProviderRate` |
| I21 | An open receipt (an item split with a line that has no member, or a member whose subtotal or share is below 0) keeps the receipt rules of I14, and its shares equal its payer lines, member by member, amounts and base amounts. A complete item split follows I18. | core (D21) |
| I22 | A group has at most one budget entity for each scope (the whole group, or one category). The scope of a budget never changes. A budget amount is above 0. | schema, core |
| I23 | Item split tax groups: each code once, every line code names a group, the group amounts sum to at most the tax, and a group with tax has lines that sum above 0. | schema, core |
| I24 | Item split receipt pictures: at most 5, each attachment once. Every line position names a picture in the list, and each box lies inside the picture (0 to 10,000) with a size. A position never changes an amount. | schema, core |
| I25 | A custom category never takes the ID of a default category. A `category.created` with such an ID is rejected. Summaries, budgets, and lists read a category ID with one resolver, where a default ID always means the default category. | core |
| I26 | Item split service split, for the single service and for each named fee on its own: absent means in proportion to the item subtotals. `equal` shares the service in equal parts, by `allocate()`, between the members with a weight above 0 on a line. `member` gives all of it to one group member, who gets a share line even with no item. The parts of each fee sum to that fee. Discount, tax, and tip never follow it. | schema, core |
| I27 | Categories have one level. A custom category's `parent_id` names a top-level category (a default without a parent, or a custom category without `parent_id`), never itself. A category that is the parent of another has no parent. | schema, core |
| I29 | Linked refunds (D39): the link is set at create and never changes. A live refund names an expense of the group that exists, is not deleted, is not a refund (amount above 0, no link), and has the same currency. The live refunds of one expense sum to at most its amount, and give each member back at most their share. An expense with live refunds stays live and keeps these rules on every update, rate confirmation, tap-to-assign, and rollback: delete its refunds first. A `batch.rolled_back` is the one path that may delete an imported expense with refunds; the refunds then stay. | schema, core |
| I30 | Comments (D60): a comment names an expense and a member of the group. Outside an import batch, the event's author is the comment's writer, both to add and to remove it. In a batch the writer is the one the backup names. The expense may be deleted already, since the comment can come from a device that was offline. A comment has no update and no `entity.rolled_back`; `batch.rolled_back` removes the comments of its batch. | core |
| I31 | Item names (D65): the printed name of an item name never changes. Another printed name is another entity. | core |

Rounding and conversion details are in [04 Algorithms](04-algorithms.md).

## 8. Worked example

Group "Flat 3", base currency EUR. Equal split. Tie-break for the extra cent follows [04 Algorithms](04-algorithms.md). Here it gives the cent to Ana.

| seq | Type | Entity | base_version to version | Author | Payload summary |
|---|---|---|---|---|---|
| 1 | `group.created` | G | 0 to 1 | Ana, device dA | name Flat 3, EUR, Europe/Berlin |
| 2 | `member.added` | Ana | 0 to 1 | Ana, dA | join 2026-01-01 |
| 3 | `member.added` | Ben | 0 to 1 | Ana, dA | join 2026-01-01 |
| 4 | `expense.created` | E1 | 0 to 1 | Ana, dA | Groceries, 3001 EUR, payer Ana 3001, shares Ana 1501, Ben 1500 |
| 5 | `expense.updated` | E1 | 1 to 2 | Ben, dB | Groceries, 4500 EUR, payer Ana 4500, shares Ana 2250, Ben 2250 |
| 6 | `entity.rolled_back` | E1 | 2 to 3 | Ana, dA | target event seq 4 |
| 7 | `settlement.created` | S1 | 0 to 1 | Ben, dB | Ben to Ana, 1000 EUR |

Resulting projection:

| Entity | Version | State |
|---|---|---|
| E1 | 3 | 3001 EUR, payer Ana, shares Ana 1501, Ben 1500, deleted false |
| S1 | 1 | Ben to Ana 1000 EUR |

| Member | Paid | Owes | Settlement | Balance |
|---|---|---|---|---|
| Ana | +3001 | -1501 | -1000 received | +500 |
| Ben | 0 | -1500 | +1000 sent | -500 |
| Sum | | | | 0 |

Transfer from simplification: Ben pays Ana 500 (5.00 EUR).
