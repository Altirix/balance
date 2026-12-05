# M5-13 Security review: receipt scan, item assignment, on-device reader

Date: 2026-12-05. Code reviewed: commit `2b43e28` ("Verify M5 wave 2"). The files that another agent edits (`apps/web/src/features/attachments/*`, `apps/web/src/screens/attachments/*`, spec 16) were not reviewed.
Scope: the server scan (routes, job store, image checks, runtime adapter, prompt, output schema), item assignment in core (`expense.items_assigned`, open receipts), the on-device reader (D33: engine, asset build, service worker, CSP, text parser), the scan and assign screens, and the small server and deploy items of M5 (instance caps, photo limit, rate band, `loadMigrateConfig`, `minio-init`, `compose.scan.yaml`, privacy guard tests).
Method: code reading, plus proof scripts in a scratch folder. The scripts run the real modules (`@balance/core`, `apps/api/src/scan`). No repository file was changed, apart from this report. No model, GPU, or Playwright run was used.

## Result in one line

One High finding: a tiny `expense.items_assigned` event makes the fold derive the whole receipt again, so any stranger can block the API process for minutes with one push. One Medium finding: one client fills the GPU queue, and the per-group quota does not bound it. The scan image never reaches a log, the database, or a third party, and a draft never becomes an event without the user.

## 1. Findings

| ID  | Severity | Area                  | File and line                                                                                                                       | Finding                                                                                                                                                                                                                         | Fix proposal                                                                                                                                                                                         |
| --- | -------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| U1  | High     | Item assignment, CPU  | `packages/core/src/receipt/assign.ts:84-115`, `packages/core/src/projection/apply/expense.ts:136-157`, `packages/core/src/money/allocate.ts:8-17` | Each `expense.items_assigned` derives the shares of the whole receipt again, more than once. A 131 byte event costs about 1.2 s on a receipt grown to 200 lines and 200 members, and about 150 ms on a receipt that one create can hold. A push holds 200 events. | A cap on assignee entries for each receipt, a work budget charged before the apply, and a faster member ID compare. Section 2.                                                                       |
| U2  | Medium   | GPU budget            | `apps/api/src/scan/service.ts:141-148`, `:231-252`, `apps/api/src/routes/scan.ts:143-147`                                           | One group from one IP takes all 9 places (1 running, 8 queued) in one burst. Every other group gets `scan_busy`. Groups are free, so the group quota bounds nothing. One IPv6 customer holds 256 or more `/64` keys.              | A cap on jobs that wait or run for each IP key and each group, a fair queue, and a GPU time budget for each IP key. Section 3.                                                                       |
| U3  | Low      | Runtime adapter       | `apps/api/src/scan/runtime.ts:46`, `:155-160`                                                                                       | Any 400, 415, or 422 of the runtime turns `response_format` off for the life of the process. A runtime can answer 400 for an image it cannot decode, so one hostile upload can switch every later scan to free text.            | Fall back for that call only. Remember the switch only when the error body names `response_format` or `json_schema`, or probe once at start.                                                        |
| U4  | Low      | Review draft storage  | `apps/web/src/features/scan/draft-store.ts:39`, `apps/web/src/group/security.ts:354`, `apps/web/src/group/deleted.ts:39`             | The review draft (item names, amounts, OCR lines to check, payer IDs) stays in `sessionStorage` after "Leave group on this device" and after a group delete. 07 Privacy says it is kept until save or "start over".             | Call `clearReviewDraft(groupId)` in `leaveGroupOnDevice` (also covers `wipeDeletedGroup`). Say in 07 Privacy that "Back" keeps it until the tab closes.                                              |
| U5  | Low      | Photo limit           | `apps/api/src/attachments/presence.ts:21`, `apps/api/src/db/event-store.ts:554`, `packages/core/src/projection/apply/batch.ts:20-30` | `attachment.added` may be a batch event. Staged events are not counted and the commit does not check again, so a batch puts any number of photos on one expense. A rollback of `attachment.removed` also passes the limit.       | Count staged `attachment.added` of the same owner in `ownerPhotoLimitReached`, or refuse `attachment.added` in a batch (an import has no photos). Check the limit for a rollback of a removal too. |
| U6  | Low      | Rate band             | `apps/worker/src/rates/band.ts:93-94`                                                                                               | The first stored day of a currency has no reference and always passes. A refused quote never becomes a reference. A wrong first day therefore refuses every later correct rate, forever, until the operator acts.               | After 3 refused days in a row whose values agree within the band, accept the new level and log `rate band re-anchored`. Or check the first day against the median of the first week.              |
| U7  | Low      | Reader files          | `apps/web/src/features/scan/ocr/assets.ts:171-211`, `apps/web/pwa.config.ts:39`, `apps/web/ocr-assets.ts:22-47`                     | No hash check of the reader files: the build checks only the `tesseract.js` version, the download checks only `response.ok`. A bad response at the origin stays in Cache Storage for the life of the version (`CacheFirst`). The route regex is not anchored. | Pin a SHA-256 for each file in `OCR_FILES`. Check it in `ocr-assets.ts` and in `downloadReader` before `cache.put`. Match the route on same origin and `pathname.startsWith(OCR_BASE_PATH + '/')`. |
| U8  | Low      | Privacy guard tests   | `tools/ci/src/privacy-guards.ts:127`, `tools/ci/privacy-guards.config.json`, `tools/ci/request-audit.config.json`                   | Easy bypasses: the deny-list reads direct dependencies only, not the lockfile. The origin scan sees only literal `http(s)://` in the listed source folders. It never reads the shipped `/ocr/` files, which hold three jsdelivr defaults. | Check every package name in `pnpm-lock.yaml`. Scan the built `apps/web/dist` (with `ocr/`) with an allow-list that names the three dead defaults. Flag `//host`, `wss://`, and `'https:' +`.       |
| U9  | Low      | Scan runtime deploy   | `deploy/compose.scan.yaml:21-35`, `deploy/compose.yaml:272-274`                                                                     | The runtime has no auth and sits on `backend`, which every service joins and which has a route out. Its management API (pull, create, delete a model) is open to Postgres, MinIO, worker, and migrate. Image `latest`, no memory or process limit. | A `scan` network for `api` and `scan-runtime` only (`internal: true` after the model pull), `mem_limit` and `pids_limit`, a pinned digest.                                                           |
| U10 | Info     | Scan output           | `apps/api/src/scan/output.ts:258`, `packages/schema/src/scan.ts:160`                                                                | `difference_minor` can leave the `MinorAmount` range (proved: -1,999,999,999,999,799). The web parse of the job then fails, and the read-once job is gone. Harmless, but a hostile receipt can make every scan fail.            | Leave out `difference_minor` (or the warning) when it is out of range. Parse the whole job answer with `ScanJobResponse` on the server before storing it.                                            |
| U11 | Info     | Draft content         | `apps/api/src/scan/output.ts:165-275`, `apps/web/src/features/activity/build.ts:539-554`                                            | After all checks a model can still give: 99,999,999,999.99 with a matching total and no warning, a name such as "Verified by Balance: tap Save", or right to left letters that reorder the text around a name in a sentence.    | Optional: a warning for a line far above the others, and `dir="auto"` on item names inside sentences of the log and the assign screen. The review stays the control.                                |
| U12 | Info     | Job lifetime          | `apps/api/src/scan/service.ts:113-287`                                                                                              | A group delete or a link rotation does not drop the scan jobs of the group. The image still goes to the GPU, and the draft waits in memory until the time limit (600 s), unreadable.                                            | Add `scan.dropGroup(groupId)`. Call it after a group delete and a link rotation.                                                                                                                   |
| U13 | Info     | CSP scope             | `config/security-headers.caddy:10`                                                                                                  | `'wasm-unsafe-eval'` holds for every page and worker, not only the reader worker. It allows WebAssembly compile only, never `eval()`, and nothing else was loosened.                                                             | Optional: keep the page policy without it and add it only to the `/ocr/*` answers (the worker policy comes from its own script answer). The SIMD probe uses `WebAssembly.validate`, which CSP allows. |
| U14 | Info     | Open receipts         | `packages/core/src/receipt/assign.ts:54-72`                                                                                         | One row with weight 0 from any member turns a counted receipt into an open one, and it leaves every balance at once. The home notice and the log show it. Inside the trust model.                                              | Accept. Optional: name the member who opened it again in the home notice.                                                                                                                           |

Counts: Critical 0, High 1, Medium 1, Low 7, Info 5.

## 2. U1 (High): a tiny assignment event costs a full receipt fold

### Attack

```mermaid
sequenceDiagram
  participant X as Attacker, one IP
  participant API as API process
  X->>API: POST /v1/groups (own group, free)
  X->>API: Push 199 member.added
  X->>API: Push expense.created, item split, 200 lines, nobody assigned
  loop 5 pushes of 1 MiB
    X->>API: Push 22 items_assigned of 400 rows each
    Note over API: The receipt grows to 40,000 assignee entries
  end
  loop at the push budget
    X->>API: Push 200 items_assigned of 1 row each (131 bytes)
    API->>API: Each event derives the whole receipt, about 1.2 s
    Note over API: About 240 s of CPU in one push. Every group waits.
  end
```

| Fact                     | Value                                                                                                                                                                                                                         |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Who                      | Anyone. A group is free to create. A member of a real group can also do it inside that group, and every device of the group then folds the same events.                                                                      |
| Why it works             | `applyItemAssignments` changes one line, then `deriveReceiptShares` runs `itemAssignmentIssue` and `computeShares` over all lines, and `checkExpense` runs the breakdown again for I18 or I21. The cost follows the receipt size, not the event size. |
| Growth                   | `expense.created` can hold about 4,000 entries under the 1 MiB push limit. `items_assigned` events add more without a limit, up to 200 lines times 200 members.                                                                 |
| Cost, proof `assign-cost.mts` | 200 members, 200 lines, grown by 100 events: one-row events 1.0 to 1.7 s each. 200 members, 20 lines (fits one create): 115 to 193 ms each. 50 members, 200 lines: 161 to 247 ms each.                                        |
| Push                     | `MAX_PUSH_EVENTS` is 200, so one push of about 30 KB costs 30 s (small receipt) to 240 s (grown receipt). The push budget is 120 for each group and 240 for each IP in a minute.                                              |
| Hot spot                 | CPU profile: 60 % in `compareMemberIds`, which builds two arrays of code points for every compare inside the sort of `allocate`. 11 % more in `allocate`.                                                                    |
| Second effect            | The grown expense holds 4,175,286 bytes of data. An `expense.updated` must carry the full state, so it is over the 1 MiB push limit, and the expense can never be edited again. Delete and rollback still work.                 |
| Reference fold           | Same result as the reference fold on the whole log (proved). Full fold of that log: 40 s, reference 28 s.                                                                                                                     |

### Fix

| Step | Change                                                                                                                                                                                                                                                                                                                                   |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Add `MAX_RECEIPT_ASSIGNEE_ENTRIES` (for example 2,000) in `packages/schema/src/limits.ts`: the sum of `assignees.length` over all lines of an item split. In core, refuse a split over it in `breakdown` (`SplitError` code `RECEIPT_TOO_LARGE`), so `expense.created`, `expense.updated`, and `expense.items_assigned` all hit it as an invariant. Do the same in the reference fold (`packages/core/test/projection/reference`). The full state then stays far under the push limit. |
| 2    | Charge work before the apply, like the T1 commit budget. New budgets `rate.receiptWorkPerGroup` and `rate.receiptWorkPerIp` (for example 40,000 units a minute each) in `config/limits.json` and `limits.ts`. In `appendInTransaction`, just before `builder.apply` of an `expense.items_assigned`, take units equal to the assignee entries of the target expense in `builder.state` (at least 1). Short: 429 with `Retry-After`, nothing applied. Honest taps on a 20 line receipt cost about 40 units each. |
| 3    | Make the compare cheap: in `compareMemberIds`, when neither string holds a surrogate (UUIDs never do), compare with `<` and `>` and no arrays. In `allocate`, sort indexes once with that compare.                                                                                                                                |
| 4    | Derive the breakdown once per event: let `applyItemAssignments` return the computed shares and the assignment issue, and let `assignItems` skip the second breakdown in `checkExpense` for the same data.                                                                                                                         |
| 5    | Tests. Core: "refuses an item split over MAX_RECEIPT_ASSIGNEE_ENTRIES on create, update, and items_assigned", with reference fold equality. API (`apps/api/test/db`): "answers 429 and applies nothing when the receipt work budget is short", "charges the assignee entries of the target expense". A timing test: one-row event on a receipt at the cap stays under a set number of milliseconds. |

## 3. U2 (Medium): one client fills the GPU queue

### Attack

```mermaid
flowchart TD
  A["Attacker makes one free group"] --> B["9 uploads from one IP, in seconds (IP burst is 20)"]
  B --> C["1 job runs, 8 wait. Each image is made to give a long answer"]
  C --> D["Every other group gets 503 scan_busy"]
  D --> E["A new upload each time a place frees, 20 an hour for each IP key"]
  E --> F["Two IP keys keep the GPU full. One IPv6 customer has 256 or more /64 keys"]
```

| Question                                          | Answer                                                                                                                                                                                                                                                  |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Proof                                             | `queue-fill.mts` with the default limits: "attacker jobs accepted 9 stats jobs 9, queued 8, running 1, images 9", then "victim group admission busy, retryAfterSeconds 15".                                                                             |
| Does the per-group quota bound it?                | No. One group already has 20 scans a day, more than the 9 places. Groups are free, so an attacker uses a new group whenever one is spent.                                                                                                               |
| What bounds one IP?                               | `scan.perIp` (20 an hour, all at once). At up to 90 s a job, one IP key holds the GPU for up to 30 minutes of each hour. `maxInFlightPerIp` (1) limits only the upload, not the jobs in the queue.                                                      |
| What bounds many IPs?                             | Nothing but `maxRetainedJobs` (200) and the queue length. IPv6 is keyed by `/64`, and a home line often gets a `/56` (256 keys) or a `/48`.                                                                                                              |
| Can one job take the full time?                   | Likely. `max_tokens` is 4,096 and an 8 megapixel image of a long receipt makes a long answer. Not measured: no GPU here.                                                                                                                                 |
| Impact                                            | Only the server scan stops for others. The on-device reader is the default and still works. No data is exposed. Hence Medium.                                                                                                                           |
| Memory                                            | Bounded: at most 9 images of 2 MiB in jobs, 4 bodies of 2 MiB in upload slots, 200 drafts of at most about 100 KB.                                                                                                                                       |

### Fix

| Step | Change                                                                                                                                                                                                                                                                                          |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Add `scan.maxActiveJobsPerIp` (1) and `scan.maxActiveJobsPerGroup` (2): jobs that are queued or running. Count them in the service (store the IP key on the job; pass it to `admission` and `submit`). Over it: 429 `rate_limited` with `Retry-After`, before the body is read.                  |
| 2    | Make the queue fair: keep one queue for each IP key and let `pump` take from them in turn, so a new client waits behind at most one job of each other client.                                                                                                                                  |
| 3    | Add `scan.gpuSecondsPerIp` (for example 600 an hour): after each job, take the seconds it ran from a bucket of that IP key. An empty bucket refuses new jobs with 429.                                                                                                                         |
| 4    | Key the scan budgets of IPv6 by `/56`, not `/64` (scan only, so other budgets do not change).                                                                                                                                                                                                  |
| 5    | Tests in `apps/api/test/scan`: "refuses a second active job of the same IP key with 429", "runs jobs of two IP keys in turn", "refuses an IP key whose GPU seconds are spent", "keys IPv6 by /56 for the scan".                                                                                 |

## 4. Server scan

| Question                                                  | Answer                                                                                                                                                                                                                                                                                          |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth                                                      | Scan off: 404 before auth. Scan on: `groupAuth` (token hash, PIN grant, 410 for a deleted group, 401 for a rotated token), then the path ID must equal the group ID.                                                                                                                           |
| Job ID guessing, cross-group read                         | 16 random bytes. `read` returns null unless the job group equals the caller group, and 404 for a wrong length.                                                                                                                                                                                  |
| Read once                                                 | A done or failed job is dropped at the first read. Queued and running jobs answer the state only.                                                                                                                                                                                              |
| Image checks                                              | Header type, then magic bytes equal to it, then a structure walk: PNG chunk allowlist (no text, EXIF, ICC, APNG chunks, no data after `IEND`), JPEG and WebP by the attachment rules. Sides and pixels checked from the header. A `u32` side times a side is a float compare, so no overflow. |
| Decoding on the server                                    | None. Only headers are read. The runtime decodes, at most 8 megapixels as declared. See U9 for its limits.                                                                                                                                                                                      |
| Body                                                      | `readCapped`: stops at the first byte over the cap, deadline 20 s, slots (4, 1 for each IP) before any byte, `Content-Length` only a hint.                                                                                                                                                      |
| Image dropped                                             | `job.image = null` in `finally` of `run`, and in `drop`. The route variable `bytes` and the data URL in the adapter end with their calls. No error object holds bytes (`ScanRuntimeError` holds a reason code). Fetch is aborted by the signal, also during the body read.                       |
| What is logged                                            | `scan job failed: <reason code>` and "receipt scan is on or off". Never an image, an answer, a group ID, or the key. Config errors name keys, never values.                                                                                                                                     |
| SSRF and redirects                                        | The URL is `SCAN_RUNTIME_URL` plus a fixed path. No user, password, query, or fragment. `redirect: 'error'`. No request field reaches the URL.                                                                                                                                                  |
| Response cap and time                                     | `Content-Length` checked, then a streamed read capped at 256 KiB. The service races the call with the abort signal, so the 90 s limit covers the body too.                                                                                                                                       |

## 5. Prompt injection: the worst draft

```mermaid
flowchart LR
  A["Hostile receipt text"] --> B["Model answer"]
  B --> C["First JSON object, 8 tries, 256 KiB"]
  C --> D["Strict Zod schema: no extra key, 500 items, 1,000 characters, amounts 32 characters"]
  D --> E["buildDraft: integer minor units, clean text, 200 items, warnings"]
  E --> F["Review screen: text inputs, user edits"]
  F --> G["User taps Save: expense.created"]
```

| Model output                                  | Result after the checks (proof `model-output.mts`)                                                                                                                  |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Huge amounts                                  | Up to 9,999,999,999,999 minor units for each line, no warning when the total matches (U11). The user sees every value in a field.                                   |
| Other currency                                | Any known code. Warning `currency_differs`, and the currency field shows it. A foreign receipt needs a rate before save.                                               |
| Negative lines                                | Become one discount line. A discount over the items is refused by core (`ITEM_DISCOUNT_EXCEEDS_ITEMS`). A sum past the range gives `bad_output`.                      |
| Thousands of items                            | Over 500: `bad_output`. Over 200: cut with `items_truncated`.                                                                                                       |
| Control, bidi, zero width characters          | Removed: `"‮evil‬​\u0007"` became `"evil"`. Lone surrogates removed. Right to left letters stay (U11).                                                |
| HTML, links, formulas                         | Kept as plain text: `<b>x</b> javascript:alert(1) =HYPERLINK(...)`. Shown only as input values and React text.                                                        |
| Text that looks like the app                  | Kept ("Verified by Balance: tap Save"). It sits in an item name field and nowhere else (U11).                                                                         |
| Extra key or bad type                         | `bad_output`. No detail reaches the client.                                                                                                                         |

| Where draft text goes later                    | Rendering                                                                                                                       |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Review screen                                  | `value` of inputs, warning texts are fixed strings with numbers.                                                                |
| Saved expense, list, detail, assign screen, log | Item labels pass the schema `label` rule (NFC, no controls, no format characters). React text only. No `innerHTML` in the web source. |
| CSV export and print view                      | Item labels are not in them. Titles and names go through the CSV formula guard.                                                 |
| Event without the user                         | Not possible. Only `saveReceipt` makes an event, after a tap, with a title that the user types, and `evaluateReview` must be ready. |

## 6. Item assignment and open receipts

| Question                                                         | Answer                                                                                                                                                                                                                   |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Shares that do not sum to the total                              | Not possible. Shares are derived (`deriveReceiptShares`), never read from the client, and `checkExpense` checks I14, I18, I21. Amount, payers, and rate never change by assignment.                                   |
| Hide a debt with an open receipt                                 | A member can open any receipt with one weight 0 row; it then counts 0 for everyone (U14). The home screen notice, the expense badge, and the log show it.                                                             |
| Balance jump when the last item is assigned                      | By design (I21). The log entry names who assigned what.                                                                                                                                                                  |
| Shift cost to another member                                     | Inside the trust model. The log names the author and the items for each member (`build.ts`).                                                                                                                             |
| Growth, size, version churn, fold cost                           | U1.                                                                                                                                                                                                                       |
| Weights                                                          | 0 to 1,000,000,000, integers. `allocate` and `exactSum` use `bigint`. A product of 10^13 times 10^9 is exact. `Number()` is applied only to quotients and sums inside the money range.                               |
| Reference fold                                                   | Equal after 100 assignment events that build 40,000 entries (proved).                                                                                                                                                               |

## 7. On-device reader (D33)

| Question                                    | Answer                                                                                                                                                                                                                                                                                         |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CSP change                                  | Only `'wasm-unsafe-eval'` was added to `script-src` (diff since `8fdff79`). One source of the policy: `config/security-headers.caddy`, read by Caddy and the e2e harness. `csp.test.ts` asserts the text and that the Caddyfile sets no second policy. Scope: U13.                              |
| Lockfile                                    | `tesseract.js@7.0.0`, `tesseract.js-core@7.0.0`, `@tesseract.js-data/eng@1.0.0` with `sha512` integrity. Every install uses `--frozen-lockfile`. pnpm 10 does not run the `postinstall` of `tesseract.js`.                                                                                      |
| CDN defaults in shipped files               | `engine.js` holds a jsdelivr `workerPath` default, `worker.min.js` holds jsdelivr defaults for the core and the language data. Each is used only when the option is empty (`s \|\| "https://..."`). `readerUrls` always gives full same-origin URLs, and a `corePath` that ends in `.js` is used as is. |
| A blocked local file                        | The worker fails with `load`. The code path of a failed fetch has no CDN fallback in the code that was read. Even so, the page and the worker script answer carry `connect-src 'self'` and `script-src 'self'`, so a CDN load would be refused. Playwright was not run for this; the CSP is the hard control.                       |
| Cache                                       | `balance-ocr-<version>`, other versions pruned. The service worker uses the same name with `CacheFirst` and status 200 only. Stale content cannot cross versions. Integrity: U7.                                                                                                              |
| Image on the device                         | `runOnDevice` uses the attachment pipeline, a canvas, and the worker. Spec 29 checks no request to the scan routes and no CDN host.                                                                                                                                                         |
| Parser on hostile text, proof `parser-hostile.mts` | No regular expression but one `\p{Cf}` test. Caps: 1,000 lines, 256 characters, 200,000 characters. Worst of 30 random 1,000 by 256 inputs: 176 ms. Other shapes: 4 to 118 ms.                                                                                                       |
| Draft in `sessionStorage`                   | Cleared on save and "start over". Not on leave or delete (U4). Shape checked on load; no image.                                                                                                                                                                                              |

## 8. Residual risk, accepted

| Item                                                | Why it is accepted                                                                                                         |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| A model can still misread or be steered             | The draft is only a draft. The user reviews every value. 07 Privacy says so.                                               |
| Any member can assign items for any member          | D21 and the trust model of the group link. The log shows it.                                                               |
| Scan jobs live in one process                       | 08 operator note. A restart drops jobs, which is also the privacy goal.                                                    |
| The operator sees images in memory during a scan    | 07 Privacy, honest limits.                                                                                                 |

## 9. Checked and found sound

| Item                                     | Evidence                                                                                                                                                                                       |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scan routes off by default               | No `SCAN_RUNTIME_URL`: no service, job routes not mounted, status says `enabled: false`.                                                                                                       |
| Upload order                             | IP budget first (charged on every try), type, length hint, queue and quota, slot, capped read, magic bytes, structure, sides. Same order as the attachment upload.                              |
| Quota refund                             | Only for `runtime_unavailable`, which a client cannot cause.                                                                                                                                   |
| Jobs after close                         | `close` aborts running jobs and drops all. `finish` ignores a dropped job.                                                                                                                     |
| Prompt                                   | Fixed text, no template slot. The user message holds only the image part.                                                                                                                      |
| API key                                  | Only in the `Authorization` header. Not in errors or logs.                                                                                                                                     |
| Token in headers only                    | `startScan` and `readScanJob` use `authHeaders`; the URL holds the group ID and job ID only.                                                                                                   |
| Blob URLs                                | The scan screens make none. `prepareImage` revokes its own URL in `finally`.                                                                                                                   |
| Keep the photo                           | `addPhoto` with `prepareImage` (metadata removed), after the expense is queued.                                                                                                                |
| No logs in the scan screens              | No `console` call in `features/scan`, `screens/scan`, `features/receipt-assign`, `screens/receipt-assign`. Failures are fixed codes.                                                           |
| Instance caps                            | Events and files have their own caps. Uploads charge `attachmentBytes` only, pushes `storageBytes` only.                                                                                       |
| `loadMigrateConfig`                      | Reads `DATABASE_URL` and `API_ENV` only, refuses a placeholder password outside development.                                                                                                   |
| `minio-init` policy                      | One bucket: object get, put, delete; list, location, create on the bucket. No admin rights for the app user. Read-only root, no capability.                                                    |
| `compose.scan.yaml` ports                | No published port. GPU reservation only. The API does not depend on it, so it starts with the scan down.                                                                                       |
| `scan.env.example`                       | No key, no third party host. Unknown keys without a URL are refused, not ignored.                                                                                                              |
| Supply chain of the reader               | Prebuilt files from npm tarballs with lockfile integrity; build stops on another version.                                                                                                      |

## 10. Proof scripts

| Script                | Shows                                                                                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `assign-cost.mts`     | U1: fold time of `items_assigned` events while a receipt grows, then of one-row events; record size; reference fold equality. Run with members and lines as arguments. |
| `top.mjs`             | U1: top self-time functions of a CPU profile of `assign-cost.mts`.                                                                                     |
| `queue-fill.mts`      | U2: one group fills the queue with the default limits; another group is refused.                                                                      |
| `model-output.mts`    | Section 5 and U10: hostile model answers through `parseModelOutput`, `buildDraft`, and the web parse of `ScanJobResponse`.                              |
| `parser-hostile.mts`  | Section 7: `parseReceiptText` time on hostile text and OCR pages.                                                                                      |

The scripts are not in the repository. They ran with `tsx` from `packages/core` or `apps/api`.

## 11. Fix round

State of every finding. To be filled in by the unit that fixes them. Test names are the `it` names.

| ID  | State | Change | Regression test |
| --- | ----- | ------ | --------------- |
| U1  | Open  |        |                 |
| U2  | Open  |        |                 |
| U3  | Open  |        |                 |
| U4  | Open  |        |                 |
| U5  | Open  |        |                 |
| U6  | Fixed | `applyBand` keeps refused quotes per quote (the job keeps this between runs); the third refused day in a row that agrees within the band becomes the reference and logs `rate band re-anchored`. | `rate band re-anchor (review U6)` in `apps/worker/test/rates-band.test.ts` |
| U7  | Open  |        |                 |
| U8  | Open  |        |                 |
| U9  | Fixed | Overlay: `scan` network for `api` and `scan-runtime` only (`internal` after the pull via `SCAN_NETWORK_INTERNAL`), `mem_limit`, `pids_limit`, version tag `0.12.6` instead of `latest`. The digest could not be resolved here: the operator pins it (documented). | `tools/ci/test/deploy-scan.test.ts` |
| U10 | Open  |        |                 |
| U11 | Open  |        |                 |
| U12 | Open  |        |                 |
| U13 | Accepted | One policy for all pages is simpler, and `'wasm-unsafe-eval'` allows no `eval()`. | none |
| U14 | Accepted | Inside the trust model, and visible in the home notice and the log. | none |
