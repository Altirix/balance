# M4-13 Security review: delete, retention, import, batches, rate check, export, payment links, deploy

Date: 2026-12-05. Code reviewed: commit `978d587` ("Settle Up in the wizard, import and rate follow-ups"). The working tree was clean at the last read.
The server, core, worker, deploy, and lint files did not change between `907f2c3` and `978d587`. The web folders that another agent edits (`features/import`, `screens/import`, `features/export`, `features/activity`, `sync/rates.ts`, `tests/e2e`) were read last, at `978d587`. Those folders are not final.
Scope: group delete and retention (routes, store, migration 0007, worker job, web 410 path), import parsing (Splitwise and Settle Up), import batches over several pushes, the server rate check, export and restore, payment links and handles, Docker and Caddy files, and the ESLint layering rules.
Method: code reading, plus proof scripts in a scratch folder. The scripts run the real modules (`@balance/core`, the ESLint config). No repository file was changed, apart from this report.

## Result in one line

One High finding: a commit of an import batch that fails re-applies every hidden batch event, and it can be sent again and again, so any stranger can block the API process. One Medium finding: any member can swap the payment handle of another member, and the pay screen gives no sign of it. No finding exposes group data, a token, a PIN, or a grant.

## 1. Findings

| ID  | Severity | Area                 | File and line                                                                                                                       | Finding                                                                                                                                                                                                   | Fix proposal                                                                                                                                                     |
| --- | -------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1  | High     | Import batch, CPU    | `packages/core/src/projection/apply/batch.ts:68-142`, `apps/api/src/db/event-store.ts:446`                                          | Staged events are not checked when they arrive. `import.committed` applies all of them in one push. A commit that fails on the last event costs about 3.1 s of CPU (proved) and stores nothing. Repeat at the push budget. | A work budget charged by `event_count` before the apply, a byte cap per batch, and a memo of refused commits. Section 2.                                         |
| T2  | Medium   | Payment handles      | `apps/web/src/screens/pay/Pay.tsx:128`, `apps/web/src/features/pay/handles.ts:44-49`                                                | Any member can replace the handle of another member with their own. The pay screen opens it with no notice. Real money goes to the wrong person, and a rollback cannot get it back.                       | Show "Payment details changed by X on DATE" on the pay screen when the last change was not made by the payee, or is recent. Section 3.                         |
| T3  | Low      | Import batch, cap    | `apps/api/src/db/event-store.ts:226-232`, `apps/web/src/features/import/run.ts:262-299`                                             | Only the device that started an import can close its open batch. Two abandoned imports (lost device, cleared browser, or a member on purpose) block every import of the group for good.                   | List open batches on the import screen with "Close unfinished import" for any member (one `batch.rolled_back`). Or skip open batches older than 7 days in the cap. |
| T4  | Low      | Import batch, commit | `packages/core/src/projection/apply/batch.ts:49-56`, `:111-126`                                                                     | The "same author and device" rule compares claims only. A member who reads the log can commit a batch of another member that is half uploaded, with `event_count` equal to what is staged.                | Inside the trust model (a member can add the same expenses directly). The log shows the commit and a batch rollback repairs it. No change, or show the event count in the log line. |
| T5  | Low      | Rate check, cost     | `apps/api/src/sync/rate-check.ts:40-49`, `apps/api/src/db/event-store.ts:427-436`                                                   | Each distinct claim does two reads, also after the push has already failed. The "later day" read has no upper date. For a currency the provider never publishes it scans every later row.                 | Skip claim checks once the push failed. Cap distinct lookups per push. Bound the later day to `date + 14`. Refuse at once a currency that `fx_rates` never had. |
| T6  | Low      | Tombstone            | `apps/api/src/db/event-store.ts:635-646`, `apps/api/src/db/group-delete.ts:102`                                                     | A new group may use the last token of a deleted group. Late devices of the old group then get 401, not 410. When the new group is deleted, `onConflictDoNothing()` skips its group ID hash.                | Refuse a create whose token hash is in `deleted_groups` (409 `group_exists`). Give the tombstone insert the target `group_id_hash`.                              |
| T7  | Low      | Web 410 path         | `apps/web/src/sync/engine.ts:356-362`, `apps/web/src/group/deleted.ts:33-37`                                                        | A 410 removes the group and the outbox at once. Unsent changes of other devices are lost with no count and no export. Only a true server 410 with code `group_deleted` triggers it.                        | Accepted in 08. Cheap step: keep the data until the member taps "Remove" on the deleted screen, and offer the JSON export there when the outbox is not empty.      |
| T8  | Low      | Retention clock      | `apps/worker/src/retention/job.ts:119-136`                                                                                          | The skew check compares two clocks that often share one host. A clock that jumps ahead and stays wrong for `warningDays` deletes quiet groups early. The "clock moved back" step sets a warning record on groups that are not in the warning period. | Set the record to null, not `now()`, when the group is not in the warning period. Stop a run that would delete more than a set share of groups, and log it.    |
| T9  | Info     | Auth cost            | `apps/api/src/auth/group-auth.ts:133-135`                                                                                           | Every unknown token now costs a second read (`deleted_groups`), also for an IP that is over its failed-auth budget.                                                                                       | When the budget is spent, answer 429 before the tombstone read.                                                                                                  |
| T10 | Info     | Create probe         | `apps/api/src/routes/groups.ts:166-168`                                                                                             | A create with the ID of a deleted group gets 410. Group IDs are in links, so a rotated-out holder learns that the group was deleted. A live ID already gives 409.                                         | Answer 409 `group_exists` for a tombstoned ID too.                                                                                                               |
| T11 | Info     | CSV export guard     | `apps/web/src/features/export/constants.ts:20`                                                                                      | The guard covers `=`, `+`, `-`, `@`, tab, CR. Labels are trimmed and refuse controls, so leading space, tab, CR, and LF cannot occur. Full-width `＝＋－＠` are not guarded.                                 | Add U+FF1D, U+FF0B, U+FF0D, U+FF20 to `CSV_FORMULA_STARTS`, as defence in depth.                                                                                 |
| T12 | Info     | Lint purity rules    | `eslint.config.js:126-171`                                                                                                          | Not caught in `packages/core/src` (proved): `import('node:fs')`, `globalThis.fetch`, `globalThis.crypto`, `Date['now']()`, `setTimeout`.                                                                   | Restrict `globalThis`, `self`, `global`, timers. Add `no-restricted-syntax` for `ImportExpression` and for a computed `Date` member.                            |
| T13 | Info     | Docker context       | `.dockerignore:8-10`                                                                                                                | `.env` and `*.local` match only the context root. An `apps/web/.env*` file would reach the web build, and Vite puts `VITE_*` values into the bundle. An `apps/api/.env` would land in the image.           | Use `**/.env`, `**/.env.*`, `**/*.local`.                                                                                                                        |
| T14 | Info     | Compose hardening    | `deploy/compose.yaml:81-105`, `:178-211`                                                                                            | `web` has no `no-new-privileges`, because Caddy needs file capabilities to bind 80 and 443 as a non-root user. The health check uses the Caddy admin API. `migrate` gets the object storage secret.        | Caddy on 8080 and 8443 inside, ports mapped, then `no-new-privileges`. `admin off` and a `/healthz` route. Give `migrate` only `DATABASE_URL`.                    |
| T15 | Info     | Caddy limits         | `config/Caddyfile:22-30`                                                                                                            | No request body limit at the edge. The API limits stay in force (1 MiB JSON, 2 MiB upload with slots and a deadline).                                                                                     | `request_body { max_size 3MB }` inside `handle /v1/*`.                                                                                                           |
| T16 | Info     | Import plan cost     | `packages/core/src/import/plan.ts:470-640`                                                                                          | A file of 200 members and 4,000 rows takes about 25 s to plan (proved, linear). It runs in the import worker of the importing device only.                                                                | Accept, or show a progress note for wide files.                                                                                                                  |
| T17 | Info     | Names and handles    | `packages/core/src/import/common.ts:282`, `packages/core/src/payment/config.ts:108`                                                 | A hostile file can add a look-alike member ("Аlice" in Cyrillic) with no `DUPLICATE_NAME` warning. A bank handle can hold text such as `https://...`. It is shown as text to copy, never as a link.        | Accept. Optional: a confusable check (Unicode skeleton) for the duplicate name warning.                                                                          |

Counts: Critical 0, High 1, Medium 1, Low 6, Info 9.

## 2. T1 (High): a failing batch commit blocks the API

### Attack

```mermaid
sequenceDiagram
  participant X as Attacker, one IP
  participant API as API process
  participant DB as PostgreSQL
  X->>API: POST /v1/groups (own group, free)
  X->>API: Push 199 member.added
  loop about 100 pushes of 1 MiB
    X->>API: Push 28 wide expense.created with batch_id B
    API->>DB: Stage and store, cheap, counted in quota
  end
  Note over X: The last staged event names a member that does not exist
  loop at the push budget
    X->>API: Push import.committed, event_count 2800
    API->>API: Apply 2799 staged events, about 3 s of CPU
    API-->>X: 422 UNKNOWN_REFERENCE, nothing stored
  end
  Note over API: The event loop is busy. Every group waits.
```

| Fact | Value |
|---|---|
| Who | Anyone. A group is free to create. No link of a victim is needed. |
| Why it works | `stageBatchEvent` checks only the type, the sender, and the count. The full checks run in `commitBatch`, for all staged events in one push. A failed push rolls back, so the batch stays open and the same commit can be sent again. |
| Setup | About 2,800 expense events with 199 participants (27,561 payload bytes each). That is the 100 MiB group quota. Each push stages 28 of them under the 1 MiB push limit. |
| Cost of one try | Proof `commit-cost.mts`: "commit try 1: refused UNKNOWN_REFERENCE after 3112 ms", same for tries 2 and 3. 1,500 events: 1,650 ms. 10,199 narrow events: 120 to 220 ms. |
| Rate | `pushPerGroup` 120 and `pushPerIp` 240 for each minute. One group can ask for far more CPU than one core has. Pushes of one group wait on the row lock, but the work is in the Node event loop, so all groups wait. |
| Server path | `appendInTransaction` calls `builder.apply(stored)` (`event-store.ts:446`) for the commit after the cheap checks. No gate or budget is in front of it. The proof runs the same `ProjectionBuilder.apply`. |
| Honest case | A real import of 10,000 wide rows also stalls the loop for some seconds at its commit. The fix below bounds that too. |

### Fix

| Step | Change |
|---|---|
| 1 | Add budgets of their own in `config/limits.json` and `packages/schema/src/limits.ts`: `rate.batchCommitEventsPerGroup` (for example 20,400 per hour) and `rate.batchCommitEventsPerIp` (for example 40,800 per hour). |
| 2 | In the push route, before the transaction, sum `payload.event_count` of every `import.committed` in the request and take that many tokens from both buckets. Without tokens: 429 with `Retry-After`, no state load. Core already refuses a commit whose `event_count` differs from the staged count, so the charge is exact. |
| 3 | Add `quota.maxBatchBytes` (for example 20 MiB counted). Refuse a batch event that would take its batch over it with code `BATCH_SIZE_LIMIT`. One commit is then a bounded stall. Keep the count of bytes per batch in `stagedBatches` or next to it. |
| 4 | Remember refused commits in memory: key `group id, batch id, head seq`, bounded (for example 1,000 keys). A later commit of the same batch at the same head gets the stored results at once. A new head clears the key. |
| 5 | Tests in `apps/api/test/db/import-batch-and-rates.test.ts`: a commit over the budget gets 429 and no event is applied (spy on the loader or count applies); a repeat of a refused commit at the same head is answered without the apply; a batch event over `maxBatchBytes` gets `BATCH_SIZE_LIMIT`. A limits test keeps the file and the defaults in step. |

The web import already stops on a 429 and retries with `Retry-After` through the sync engine, so step 2 needs no web change.

## 3. T2 (Medium): a member can swap the payment handle of another member

### Attack

```mermaid
flowchart TD
  A["Mallory edits Bob in Members, Payment details"] --> B["member.updated sets Bob's Revolut handle to mallory"]
  B --> C["Alice opens Settle up, then Pay Bob"]
  C --> D["Pay screen builds revolut.me/mallory"]
  D --> E["Alice pays Mallory. Bob gets nothing."]
  E --> F["The log line says Mallory updated Bob, nobody checks it"]
```

| Question | Answer |
|---|---|
| Can a handle open a hostile URL? | No. Each provider has a fixed `https` host, an allowlist pattern with fixed lengths, strict encoding, and `safeUrl`. `buildPayment` refuses a stored value that changes when cleaned again. No scheme, host, path, or query comes from the handle. |
| Can a member redirect a payment? | Yes. `member.updated` carries the full handle list. Any link holder can write it for any member (07 Privacy, section 5). The pay screen shows the provider name and an open button only. |
| Is it inside the trust model? | Yes, a member can edit anything. But this one moves real money outside the app, at once and for good. A rollback cannot undo it. Hence Medium. |
| Anchor attributes | `target="_blank"` and `rel="noopener noreferrer"` on the pay link. Good. |

### Fix

| Step | Change |
|---|---|
| 1 | In `screens/pay/Pay.tsx`, find the last event of the payee that changed `payment_handles` (read the events of entity `member` with the payee ID from the log, newest first, and compare the handle list with the one before). |
| 2 | When that event has an `author_member_id` other than the payee, or is less than 30 days old, show a notice above the ways to pay: "Payment details changed by NAME on DATE. Check them with PAYEE before you pay." Put the text in `en.pay.ts`. |
| 3 | Optional: in `PaymentHandles.tsx`, when the author is not the member being edited, say "You are changing the payment details of NAME". |
| 4 | Tests: the pay screen shows the notice for a handle set by another member, and for a recent change by the payee; it shows none for an old change by the payee. |

## 4. Group delete and retention

| Question | Answer |
|---|---|
| Delete or keep without valid credentials? | No. Both routes use `groupAuth` (token, then grant when a PIN is set). Under the group row lock, `assertCredentials` checks the token and the grant again (`deleteGroupByMember`, `keepGroup`). |
| Rotated-out token, or no PIN grant? | An old token finds no live group and is not in the tombstone (only the last token is): 401. A device without a grant gets 403 `pin_required`. A rotation or PIN change after `groupAuth` makes the store call throw. |
| Does 410 leak a deleted group to someone who never had the token? | Not through `groupAuth`: 410 needs the hash of the last token. Through the create route, yes, for anyone who knows the group ID (T10). |
| `dueForDeletion` and NULLs, time zones, clocks | `last_activity_at` is NOT NULL. A NULL warning record is never due. All columns are `timestamptz` and all times come from `now()` of the database. The rule needs a warning record that is `warningDays` old. `markIfDue` checks the rule again under `FOR UPDATE`, and a member push takes the same lock and clears the record. A live group is never deleted on one reading. See T8 for clock jumps. |
| Paths that refuse a deleted group | `groupAuth` (410 before the PIN check), `appendInTransaction` (also the worker), `reserveAttachment` through `assertCredentials`, `lockGroup` (PIN, rotation), stream hub recheck (closes), bill tick (`postChunk`), create with a tombstoned ID (`isDeletedGroupId`). |
| Purge order and the upload race | Mark and tombstone, objects, rows, objects again, group row. Each step is safe to repeat. `finishGroupPurge` refuses an unmarked group. An upload reserved before the mark loses its object in the second pass, or deletes it itself when its row check finds no row. |
| Keep route as an abuse vector | Push budget, row lock, one update, only in the warning period. A link holder can keep a group alive, as by adding an entry. A stranger cannot. |
| Web 410 | Only `ApiError.isGroupDeleted` (status 410 and code `group_deleted`) from the group's own calls (pull, push, read, join, planned date, delete). The stream only asks for a pull. Unsent work is lost (T7). |

## 5. Import parsing

| Check | Result |
|---|---|
| CSV reader time | Linear. One `indexOf` per quote. Proof `csv-hostile.mts`: 5 MiB of doubled quotes 23 ms, unterminated quote 31 ms, 5 MiB of line feeds 37 ms, 5 MiB of commas 24 ms, 200 quoted cells times 8,700 rows 183 ms. |
| Limits | 5 MiB, 10,000 rows, 205 columns, 1,000 characters for each cell, 100 row errors. Checked during the read, so nothing grows past them. |
| Regular expressions | All anchored with no nested quantifier: decimal, Settle Up date, category prefix, handle patterns. |
| Decimals and big numbers | Text over 64 characters refused before the pattern. At most 16 integer and 10 fraction digits. `bigint`, then a check against `MAX_MINOR_AMOUNT`. Row sums in `bigint`. A plan that would overflow on conversion gets `EVENT_INVALID`, no throw (proved). |
| Member count | Splitwise: 200 by the column limit. Settle Up: stops once the union of names passes 200. |
| Prototype keys | Names and headers go into `Map` and arrays only. Rates are read with `hasOwn`. Proof: members `__proto__`, `constructor`, `toString` parse and pollute nothing. |
| Unicode | New names pass the schema `label` rule: NFC, no controls, no bidi or other format characters. Look-alikes stay possible (T17). |
| Formula cells | Kept as plain text, never evaluated. The CSV export guards them again. |
| Events the server accepts | The server runs the same core fold on every event. A plan cannot store more than a hand-made push can. |

## 6. Import batches and the rate check

| Question | Answer |
|---|---|
| Unbounded hidden data, or quota bypass? | No. Staged events are inserted and counted like any event (`checkQuota`, instance cap). A batch holds at most 10,200 events. The open batch cap is 2 (most 20). The cost is CPU at the commit (T1). |
| Staging a change that a forged commit reveals | Possible, inside the trust model (T4). |
| Open batch cap abuse | T3. |
| Close by rollback | Any member can close any open batch. That frees the cap. The UI offers it only to the device that owns the import (T3). |
| `event_count`, closed batch, later edits | The commit must match the staged count. A closed or committed batch takes no more events. A second commit hits the existing batch record. A rollback retires the entities, also after edits, and keeps members as archived. |
| Rate check bypasses | None found. Batch events are create events and are checked at staging. An update that keeps currency, date, and every rate field claims nothing, and so cannot add a new provider rate. A manual record is not provisional, so a confirmation never applies to it. A named published day must equal the day of the lock. Comparison is exact on mantissa and scale. |
| Cost per push | At most two reads per distinct date and currency pair, cached for the push (T5). |

## 7. Export and restore

| Check | Result |
|---|---|
| CSV injection | Guard on every text cell; numbers are built from minor units. See T11. |
| Print view | React text only. No `innerHTML`, no `dangerouslySetInnerHTML`, no style attribute, no URL from data. |
| Restore size | `file.size` is checked against 64 MiB before `file.text()`. The event count is checked before the full Zod parse. Unknown keys are stripped, so deep nesting under them is not walked. |
| Restore target | Always a new group with a new random ID and token. All IDs are mapped. A file cannot reach an existing group. |
| Secrets in the export | Allowlist `toExportEvent` and a strict top level. No token, PIN, grant, or device ID. |

## 8. Residual risk, accepted

| Item | Why it is accepted |
|---|---|
| Any link holder can delete the group | D27. The PIN guards a leaked link. The typed name stops mistakes, not attacks. |
| Tombstones never expire | Two hashes, no content (08 open item "Tombstone"). |
| A JSON restore on another server stops with `RATE_UNAVAILABLE` | Known S3 trade off. |
| A restore or an import keeps handles from the file | The restorer sees the members in the preview. Same as T2 once restored. |

## 9. Checked and found sound

| Item | Evidence |
|---|---|
| Delete needs token, grant, and the typed name | `groupAuth`, then `deleteGroupByMember` with `assertCredentials` and `groupNameConfirms` under the row lock. Own budgets `groupDeletePerGroup` 5 and `groupDeletePerIp` 10 for each hour. |
| 410 before the PIN check is no leak | It needs the last token, which is 128 bits. |
| Failed-auth budget is not charged for 410 | The request proved the token. Other failures still charge it. |
| Tombstone content | `group_id_hash` and `token_hash` only, length checks of 32 bytes. |
| Mark is atomic | `deleted_at` and the tombstone in one transaction with `notifyGroupChanged`. |
| Purge cannot touch a live group | `finishGroupPurge` and `lockMarked` select only rows with `deleted_at` set. The event trigger allows DELETE only with `balance.purge_group_id` for this group in this transaction. |
| Worker isolation | The retention job catches its own errors, logs codes and counts, never a group ID. Purges per run are capped. |
| Worker posts do not keep a group alive | `last_activity_at` moves only when a member event is stored. |
| Batch sender rule and size | `sameSender` on every staged event and on the commit. `BATCH_SIZE_LIMIT` at 10,200. |
| Batch types | Only create events, never `group.created`, a rollback, an update, or a confirmation. |
| Rate claims | `providerRateClaim` covers created, updated, and confirmed events of both entity types. `checkProviderRate` uses `lockRate`, `rateIsFinal`, `ratesEqual`, and the rate date. |
| Payment URLs | Fixed host per provider, allowlist patterns (ASCII, bounded), `encodeStrict`, `safeUrl` prefix and character check, re-clean check. Revolut `.` cannot form a `..` segment (first character is a letter or digit, no `/`). |
| EPC text | Name and remittance lose controls, format characters, and line breaks; lengths cut. IBAN must pass mod 97. |
| Copy details | Bank and IBAN values are shown in `<code>` and copied, never linked. |
| Base images | Node, Caddy, and Postgres pinned by digest. |
| Secrets in images | Env files are not copied. `config/*.env` is ignored. Code is root-owned, apps run as `node` or `balance`. |
| Published ports | Only `web` (80, 443, 443/udp). Postgres, MinIO, API have none. |
| Container hardening | API and worker: read-only root, `tmpfs` `/tmp`, `cap_drop: ALL`, `no-new-privileges`, `init`. |
| Placeholder passwords | `preflight` stops the stack. API and worker refuse `change-me` secrets outside development. |
| Caddy proxy | `X-Forwarded-For` replaced with the peer address (one hop). No access log. Stream not compressed, `flush_interval -1`. CSP, `nosniff`, `no-referrer`, HSTS, COOP, Permissions-Policy on every answer. |
| Workspace imports | `no-restricted-imports` with `regex` patterns works in ESLint 10. Static Node built-in imports in core are refused (proved). |

## 10. Proof scripts

| Script | Shows |
|---|---|
| `commit-cost.mts` | T1: a commit of 2,800 wide staged events that fails on the last one takes about 3.1 s, three times in a row. Also 1,500 wide and 10,199 narrow events. |
| `fold-cost.mts` | 200 wide expenses applied one by one cost about 0.5 s; a normal push holds about 28 of them under the 1 MiB limit. |
| `csv-hostile.mts` | Parser times for hostile inputs, prototype names, source detection. |
| `plan-hostile.mts`, `plan-scale.mts` | Overflowing conversions give `EVENT_INVALID`. Plan time is linear: 500 rows 2.3 s, 1,000 rows 4.9 s, 2,000 rows 9.8 s, 4,000 rows 24.6 s at 200 members (T16). |
| `lint-bypass.mjs` | T12: which purity breaks the core lint rules catch and which they miss. |

The scripts are not in the repository. They ran with `tsx` from `packages/core`, and with Node for the lint probe.

## 11. Fix round

State of every finding. To be filled in by the unit that fixes them. Test names are the `it` names.

| ID  | State | Change | Regression test |
| --- | ----- | ------ | --------------- |
| T1  | Fixed | New budgets `rate.batchCommitEventsPerGroup` (20,400 an hour) and `rate.batchCommitEventsPerIp` (40,800 an hour) in work units, with buckets of their own. The push route takes the `event_count` of every `import.committed` (each at most 10,200) before the transaction: short gives 429 with `Retry-After` and no state load; more than one push can pay gives 413 `batch_too_large`. Just before a commit applies, the store runs the cheap checks (core `checkCommitBeforeWork`) and takes the byte part on top (one unit for each 4096 counted bytes of staged events, `commitWorkUnits`), else 429 and nothing applied. A stored repeat gets its units back. `quota.maxBatchBytes` (32 MiB counted) refuses a batch event with `BATCH_SIZE_LIMIT`. `sync/refused-commits.ts` remembers 1,000 refused commits by group, batch, and head; only a failure of a staged event is kept. Cost of a failing commit, proof `commit-cost.mts` on this machine: before about 2.7 to 3.1 s for every try, at the push budget; after, through the real push route on PGlite with the default limits: about 1.0 s for the first try at the byte cap, 4 to 5 ms for each repeat at the same head, and 429 after two full tries for each group and hour (about 2.5 s of work an hour for each group, 5 s for each IP). Largest legal import (10,200 events, 30.3 MiB) commits in about 0.6 s for 10,199 units. See the note below. | `apps/api/test/db/import-batch-and-rates.test.ts`: "answers 429 with Retry-After and loads no state when the commit budget is short", "charges the staged bytes of a wide batch before the commit applies", "gives the units of a repeated stored commit back", "answers 413 batch_too_large for commits that no budget can ever pay in one push", "answers a repeat of a refused commit at the same head from memory, without the work", "keeps at most the set number of refused commits", "refuses a batch event that would take its batch over maxBatchBytes". `packages/core/test/projection/batch-pushes.test.ts`: "runs the cheap commit checks alone, before any staged event applies (M4-13, T1)". `apps/api/test/security/rate-limit.test.ts`: "takes and gives back a cost of many tokens, with the wait for that cost (M4-13, T1)". `limits-config.test.ts`: "refuses a batch commit budget below the largest batch (M4-13, T1)", "lets the largest legal import commit within the default budgets (M4-13, T1)". |
| T2  | Fixed | Pay screen shows a notice (alert role, text label) when the last change of the payee's handles was made by another member or is under 30 days old (`HANDLE_CHANGE_RECENT_DAYS`). The details form warns and asks to confirm when a member edits another member. | `apps/web/test/pay.test.tsx`: "shows a notice that a screen reader announces when another member set the handle", "shows a notice for a recent change by the payee", "shows no notice for an old change by the payee", "warns, asks to confirm, and saves only after the confirm". E2E spec 21. |
| T3  | Fixed (server) | An open batch whose newest event is older than `quota.openBatchMaxAgeDays` (7) does not count toward `maxOpenBatchesPerGroup`; it can still commit or be closed. Core already lets any member on any device close an open batch with `batch.rolled_back` (no sender rule, same trust as a rollback of a committed batch). Now tested and documented (03 Data model 4 and 5b). The import screen button for other members is web work. | `import-batch-and-rates.test.ts`: "does not count an open batch older than openBatchMaxAgeDays toward the cap", "lets any member on another device close an open batch". `batch-pushes.test.ts`: "lets any member on any device close an open batch of another member (M4-13, T3)". |
| T4 | Accepted | Inside the trust model: any member can change any entry. The log shows the commit, and a batch rollback repairs it. | None. |
| T5  | Fixed | No rate claim is read once the push has failed. At most `sync.maxRateLookupsPerPush` (50) window reads for each push; one more gives 413 `batch_too_large`, so the client splits. The "later day" read stops at `date + 14` (`RATE_FINAL_SEARCH_DAYS`), so both reads are bounded primary key ranges. A currency that `fx_rates` never held gets `RATE_UNAVAILABLE` with no window read (`RateQuoteDirectory`, list kept for 600 s). | `import-batch-and-rates.test.ts`: "reads no rate claim once the push has failed (M4-13, T5)", "answers 413 batch_too_large for a push with more rate lookups than the cap (T5)", "refuses at once a currency the rate table never had, with no window read (T5)", "keeps the list of known currencies for a while, then reads it again (T5)", "looks for the day that makes a rate final only 14 days ahead (T5)". |
| T6  | Fixed | A create whose token hash is in `deleted_groups` gets 409 `group_exists`; a link rotation to such a token gets 409 `token_in_use`. The tombstone insert has the conflict target `group_id_hash`. A group made before the fix that holds an older tombstoned token gets a stand-in token hash in its own tombstone, so its delete never fails and its ID is still kept. | `apps/api/test/routes/group-delete.test.ts`: "refuses a create with the last token of a deleted group (T6)", "refuses a link rotation to the last token of a deleted group (T6)", "keeps the group ID hash of a group whose last token is already in a tombstone (T6)". |
| T7  | Fixed | A 410 with unsent changes keeps the data (`deleted_held`), stops sync for the group, and shows the deleted screen with the count, "Export my copy", and "Remove from this device". No unsent change wipes at once, as before. | `apps/web/test/group-delete.test.tsx`: "keeps the data, shows the count, and stops sync for the group", "exports a copy from the local data, and the remove button then wipes", "wipes at once when nothing is unsent". E2E spec 23. |
| T8  | Fixed | The "clock moved back" step sets a future warning record to null; the warn step of the same tick records it again only for a group in the warning period. New `retention.maxDueSharePercent` (10): when at least 5 groups (`RETENTION_DUE_SHARE_MIN_GROUPS`) and more than that share of live groups are due, the tick deletes none, reports `skipped: due_share`, and logs `retention deletes stopped: due_share`. | `apps/worker/test/retention.test.ts`: "clears a future warning record of a group that is not in the warning period (T8)", "deletes none and logs due_share when too many groups are due at once (T8)", "resets a warning record that lies in the future (the clock moved back)". |
| T9  | Fixed | `groupAuth` reads the failed-auth budget (`checkAuthFailure`, no token used) before the tombstone read; spent gives 429. | `group-delete.test.ts`: "answers 429 before the tombstone read when the failed-auth budget is spent (T9)". |
| T10 | Fixed | A create with a deleted group ID (or its last token) gets 409 `group_exists`, as a live ID does. The web create flow does not read 410 on create. | `group-delete.test.ts`: "never lets a client make the same group ID again, and answers like an ID in use (T10)". |
| T11 | Fixed | U+FF1D, U+FF0B, U+FF0D, U+FF20 added to `CSV_FORMULA_STARTS`. | `apps/web/test/export-csv.test.ts`: "guards the full-width formula starts (security review T11)". |
| T12 | Fixed | Core rules refuse `globalThis`, `self`, `global`, timers, `queueMicrotask`, `ImportExpression`, and computed `Date` and `Math` members. | `tools/ci/test/lint-purity.test.ts`: "refuses %s in packages/core" (14 snippets), "allows pure code", "does not apply the core rules to other packages". |
| T13 | Fixed | `.dockerignore` uses `**/.env`, `**/.env.*`, `**/*.local`. No `*.env.example` file matches them, so none the build needs is lost. | None. Config only. Checked by reading the patterns against the files in the repository. |
| T14 | Fixed, not run | Caddy listens on 8080 and 8443, host ports 80 and 443 map to them, `web` gets `no-new-privileges` and no capability. `admin off`, `/healthz` on the plain HTTP port for the health check, own redirect to https. `migrate` reads `config/migrate.env` (only `DATABASE_URL`). The migrate script reads `DATABASE_URL` only (`loadMigrateConfig`), so compose sets no filler value any more (later fix; test `apps/api/test/config.test.ts`: "needs DATABASE_URL only, and nothing of the API settings"). | None possible: `docker compose config -q` passes with temporary env copies. No Caddy binary on the machine, so `caddy validate` was not run. The stack was never built or run. |
| T15 | Fixed, not run | `request_body { max_size 3MB }` in `handle /v1/*`. The largest API bodies are a 2 MiB attachment and a 1 MiB push. | None possible (no Caddy binary). |
| T16 | Accepted | The cost is on the importing device only, in a worker, and it is linear. | None. |
| T17 | Fixed (open item round), names only | New core `nameSkeleton` (`packages/core/src/import/lookalike.ts`): NFKD with marks removed, a table of Cyrillic, Greek, and Armenian letters that look like Latin ones, capital I as l, 0 as o, 1 as l, rn as m, vv as w. Both planners (Splitwise and Settle Up) warn with the new code `LOOKALIKE_NAME` ("Two members will have names that look alike") when a new name is not an exact duplicate but has the skeleton of an existing or earlier new name. A warning only: it never maps, merges, or refuses a name, and the suggested mapping still needs an exact name. A short table, not the full UTS 39 list. The bank handle part stays accepted: it is shown as text to copy, never as a link. | `packages/core/test/import/lookalike.test.ts` (look-alike pairs, distinct pairs, a long name); `plan.test.ts`: "warns about a new name that only looks like a member name (security review M4-13, T17)"; `settleup-plan.test.ts`: "warns about new names that look alike, and keeps the exact duplicate warning (M4-13, T17)". |

Note on T1. The review asked whether `stageBatchEvent` could check each batch event against a staged view, so a commit never fails late. It cannot, as a small sound change. Events of other members come between the parts of a batch and can make a staged event fail later: a direct create with the same entity ID (the proof of the fix uses this), a member period change or archive, or a rollback of another batch. A staged view would need a projection copy for each open batch on every device, and checks on every direct event against all staged IDs, in core and in the reference fold. So the fix bounds the work instead, and the idea is an open item.

Note on the refused commit memory. A refusal is kept for the batch at the head where it happened, also when other events came before the commit in that push. So a push cannot dodge it with one valid event in front. Only the device of the batch can commit it, and that device never sends a refused commit again, so an honest client never sees a stale verdict.
