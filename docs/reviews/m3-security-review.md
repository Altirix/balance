# M3 security review: uploads, live stream, rates, rate confirmation

Date: 2026-12-04. Code reviewed: commit `3cf5e54`. The working tree also held a core change for S4, which the review names only where it changes a finding.
Scope: attachment upload and download, object storage and SigV4, migrations 0005 and 0006, Server-Sent Events, the rate route and the rate worker, provisional rates and rate confirmation, orphan clean up, the web attachment and stream code, and config and deploy files.
Method: code reading, plus proof scripts in a scratch folder. The scripts run the real modules (Hono app on PGlite with the shipped limits, `@balance/core`). The review changed no repository file.

## Result in one line

One High finding: the upload route has no cap on file bodies held in memory, so a stranger can make the API run out of memory. No finding exposes group data, a token, or a file of another group.

## 1. Findings

| ID | Severity | Area | File and line | Finding | Fix proposal |
|---|---|---|---|---|---|
| S1 | High | Upload, memory | `apps/api/src/routes/attachments.ts:71-93`, `:128-163` | Every upload buffers up to 2 MiB in memory. Nothing caps how many bodies are read at once. One IP holds 120 MiB (proved). A few IPv6 /64 prefixes crash the API. | A process slot gate and a per-IP slot gate before `readCapped`, and a body deadline. Section 2. |
| S2 | Low | Quota | `apps/api/src/attachments/store.ts:95`, `apps/api/src/security/instance.ts:117` | Attachment bytes and event bytes share `maxInstanceStorageBytes`. Files from new groups can fill it. Then every push of every group gets `instance_full`. | A separate instance cap for attachment bytes. A full file store then refuses uploads only, never event pushes. |
| S3 | Low | Rate confirmation | `packages/core/src/projection/apply/expense.ts:89` (at the reviewed commit), `apply/settlement.ts:43` (same) | A member can send `expense.rate_confirmed` with any rate whose base values agree. It never conflicts and stores `rate_source: provider`. Proved: 120.00 EUR became 1.20 EUR. | Inside the trust model (any member can edit). Check confirmations against the server `fx_rates` table, or show the rate change in the log line. Section 3. |
| S4 | Low | Rate confirmation | same as S3 | Known limit, confirmed at the reviewed commit. A confirmation planned for the old date applies after a date-only edit. The old date's rate is stored as final `provider`. A new plan never repairs it. | The core change in the working tree adds a `base_version` check and a rate date window. It closes the proof. Section 3. |
| S5 | Low | Orphan clean up | `apps/api/src/attachments/store.ts:197-267`, `apps/api/src/db/event-store.ts` (append) | The append path never checks that the file of `attachment.added` exists. A device that pushes its event more than 24 hours after its upload loses the file for everyone. Its own copy says "uploaded", so it never uploads again. | Refuse `attachment.added` when no ledger row with the same SHA-256 exists (409 `attachment_missing`). The client then puts the blob back to `queued`. |
| S6 | Low | Download cache | `apps/api/src/routes/attachments.ts:323`, `apps/web/src/api/attachments.ts:87` | The answer has `Cache-Control: private, immutable` and the fetch has no `cache` option. The browser may keep the photo in its HTTP cache. "Leave group" does not clear that cache. | Send `Cache-Control: no-store` on a download. Add `cache: 'no-store'` to the download fetch. The app keeps its own copy in IndexedDB. |
| S7 | Low | Stream caps | `apps/api/src/sync/stream-hub.ts:370-373` | Any link holder can fill the 50 streams of a group from 3 addresses. Many addresses can fill the 2000 streams of a process. Members then lose live updates and pull every 60 s. | Accept, or count streams for each device ID inside a group, and lower `maxPerIp` for one group. Sync is not stopped (F3). |
| S8 | Info | Stream open budget | `apps/api/src/routes/stream.ts:76` | A refusal for a full cap gives the open token back. A client can retry with no limit, and each try does one token lookup. | Do not refund when the refusal is `group` or `ip`. Refund only for `instance` and `closing`. |
| S9 | Info | Stream revocation | `apps/api/src/sync/stream-hub.ts:288` | While the LISTEN connection is down, the poll reacts only to a new head. A rotation does not move the head. A revoked stream stays open until the next recheck (at most 30 s). | Accept (bounded by `recheckSeconds`), or run the full check in the poll. |
| S10 | Info | Orphan object | `apps/api/src/routes/attachments.ts:232` | The repeat path puts a missing object again without the row check that the first path has. A purge or a clean up between the two steps leaves an object with no row. Nothing deletes it. | Call `attachmentRowExists` after that put too, as on the first path. |
| S11 | Info | S3 adapter | `apps/api/src/storage/s3.ts:79` | `AbortSignal.timeout(30 s)` also ends the body. A download that a slow client reads for more than 30 s is cut. The comment says "until the headers arrive". | Clear the timer when the headers arrive, and rely on the client abort for the body. |
| S12 | Info | Rate worker | `apps/worker/src/rates/frankfurter.ts:152-168` | A provider answer that passes the schema is stored as is. A wrong day (for example 100 times the last rate) becomes a `provider` rate and is confirmed into expenses. | Refuse and log a quote that moves more than a set factor against the last stored day. |
| S13 | Info | Deploy | `config/api.env.example:26-27`, `config/worker.env.example:54-55`, `deploy/compose.yaml:42` | The examples give the API and the worker the MinIO root user. The MinIO image has a floating tag (F9). | Make a MinIO user with a policy for this bucket only, in the README steps and the examples. Pin the image (F9). |

Counts: Critical 0, High 1, Medium 0, Low 6, Info 6.

## 2. S1 (High): upload bodies fill the API memory

### Attack

```mermaid
sequenceDiagram
  participant X as Attacker, one IPv6 /64 each
  participant API as API process
  X->>API: POST /v1/groups (2 groups, a new random token)
  loop 60 times
    X->>API: PUT /attachments/{new id}, 2 MiB, then stall
  end
  API->>API: readCapped keeps 2 MiB for each request
  Note over API: 120 MiB for each /64 for up to requestTimeout (30 s)
  X->>API: Repeat from 16 or more /64 prefixes
  API--xAPI: Out of memory. Every group is down.
```

| Fact | Value |
|---|---|
| Who | Anyone. A group is free to create (`groupCreate`: 10 for each hour for each IP). No link of a victim is needed. |
| Budget used | `uploadPerIp` 60 and `uploadPerGroup` 30 for each minute. A burst of 60 passes at once. |
| Hold time | Each body may arrive over `requestTimeout` (30 s). The refill is 1 for each second, so 60 stay in flight. |
| Memory for each IP key | 60 times 2 MiB, so 120 MiB. At the end of a read, `readCapped` copies the chunks into one array, so the peak is about twice that. |
| Many keys | An IPv6 key is a /64. One /48 holds 65,536 of them. 16 keys need about 2 GiB. |
| Proof | `upload-memory.mts` with `DEFAULT_LIMITS`: 60 stalled uploads from one IP. Result: "bytes read by the server: 120 MiB, arrayBuffers grew 119 MiB". All 60 were read in full, none was refused for load. |

### Fix

| Step | Change |
|---|---|
| 1 | Add `upload.maxInFlight` (default 8) and `upload.maxInFlightPerIp` (default 2) to `config/limits.json` and `packages/schema/src/limits.ts`. |
| 2 | In `attachmentRoutes`, after `limits.upload` and before `readCapped`, take one process slot and one IP slot. With no slot, answer 429 with `Retry-After` and read no body. Give both slots back in `finally`. |
| 3 | Give `readCapped` a deadline (for example 20 s, from config). On the deadline, cancel the reader and answer 408. |
| 4 | Optional: when `Content-Length` is present and at most 2 MiB, read into one array of that size. This removes the second copy. |
| 5 | Test: with `maxInFlight` 2, a third stalled upload gets 429 before any body byte is read. Same for the per-IP slot. A deadline test gets 408. |

The client already retries 429 with `Retry-After` (`features/attachments/queue.ts:271`), so no web change is needed.

## 3. Rate confirmation (S3, S4)

| Question | Answer |
|---|---|
| Can a member shift balances with a forged confirmation? | Yes. Core checks only that the lines match and that the base values follow from the given rate. Proof (a): a USD expense of 10,000 at 1.2 (base 12,000) took a confirmation at 0.012. The base became 120, the source `provider`. |
| Is it more than a normal edit allows? | No for the amounts. `expense.updated` can set any rate, and `expense.created` may already claim `provider`. Two things are new: the event never raises a conflict notice, and the log line says "confirmed the rate", which reads as automatic. |
| Is it inside the trust model? | Yes. Any link holder can change any expense (06 Privacy, section 5). The log shows the event and rollback repairs it. Hence Low. |
| Stale confirmation at the reviewed commit | Proof (b): plan on 2026-01-09, another device moves the date to 2026-03-02, then the plan arrives. Stored: rate of 2026-01-09, source `provider`, base 8,333. The rate of the new date gives 4,000. A new plan finds nothing to do. |
| Stale confirmation with the core change | `packages/core/src/projection/apply/rate.ts` applies a confirmation only when `base_version` equals the record version, and checks the rate date window. The same proof (b) is then a no-op and the record stays provisional for a new plan. Proof (a) still passes. |

Fix for S3. The server owns `fx_rates`. For `*.rate_confirmed`, compute `lockRate` on the server table for the record date and refuse a different rate with 422. Keep the client plan as it is. Until then, add the old and new rate to the log line of a confirmation.

Fix for S4. Keep the core change: it needs core and reference model tests, the currency property tests, and the end-to-end suite.

## 4. Residual risk, accepted

| Item | Why it is accepted |
|---|---|
| A removed attachment keeps its file and its quota | A rollback can bring it back (02 Architecture, 5g). Only a group delete frees the space. |
| The server cannot see metadata hidden in picture data | The allowlist scan refuses every known metadata part. The client re-encodes on a canvas, so GPS from the camera never reaches the file. |
| `fx_rates` and `GET /v1/rates` are public | Rates are public data. The answer holds no group data. |
| The worker tells the provider its own IP and the backfill dates | No group data and no user date leave the server (06 Privacy, section 3). Clients never call the provider. |

## 5. Checked and found sound

| Item | Evidence |
|---|---|
| Upload and download need the group token and, with a PIN, the grant | `groupAuth` on `ATTACHMENT_PATH` with `requireGrant` default true. The path group must equal the token group. |
| Upload after a rotation or PIN change | `reserveAttachment` locks the group row and runs `assertCredentials` (PIN review, R2) before the ledger row. |
| No cross-group read or write | The download reads the ledger and the key with the group of the token. The key is `<groupId>/<attachmentId>`, both canonical UUIDs (`objectKey`). Every adapter checks the key shape again (`assertSafeKey`). |
| No path traversal | Keys allow only `[A-Za-z0-9_-]` segments. The filesystem adapter joins checked segments only. |
| Type and magic bytes | The header type must be `image/webp` or `image/jpeg`, and `sniffImage` must agree. The stored type comes from the bytes. |
| Metadata scan | WebP: only `VP8 `, `VP8L`, `VP8X`, `ALPH` chunks, no ICC, EXIF, XMP, or animation flag, no bytes after the RIFF end. JPEG: only frame, table, scan markers, and a JFIF header without a thumbnail. Both loops are linear and bounds-checked. |
| Size | `Content-Length` is a hint only. `readCapped` cancels at the first byte over 2 MiB. Width and height are at most 1600. The table has matching CHECK constraints. |
| Hash | The server SHA-256 must equal `X-Attachment-Sha256`. The client checks size, type, and SHA-256 of every download against the event. |
| Same ID twice | The ledger primary key lets one upload win. Another hash gives 409. A file is never overwritten. |
| Quota race | File count and bytes are read and the row is inserted under the group row lock. |
| Download headers | Type from the ledger, `nosniff`, `Content-Disposition: inline` with a fixed name, `Content-Security-Policy: default-src 'none'; sandbox`. |
| SigV4 | Signs host, date, payload hash, and content type. Canonical path and query are encoded once. A test checks the AWS example. `redirect: 'error'`. Errors carry the status only. |
| Storage secrets | The secret is read from the environment only. The API and the worker refuse a `change-me` secret outside development. |
| Orphan clean up race | The clean up locks the group row and checks again for an event before it deletes. A push takes the same lock. The object goes after the commit. |
| Worker isolation | The bill tick, the rate job, and the clean up each catch their own errors and log a code only. |
| Stream auth | `groupAuth` on connect. Token and grant only in headers. The web client uses `fetch`, not `EventSource`, so no token is in a URL or a log. |
| Stream after rotation, PIN set, change, or removal, unlock at the cap, purge | Each runs `notifyGroupChanged` in its transaction. The hub checks token and grant hashes again and closes failed streams. A database error closes the streams of that group. |
| Stream content | Only `retry`, `ready` with the heartbeat, and `head` with the seq. The notice payload is `<group id>:<seq>`. |
| Slow stream client | `@hono/node-server` waits for `drain`. More than 16 queued blocks close the stream. Lifetime is at most 3600 s. |
| Client stream parser | A block over 16,384 characters is an error. A `head` without a safe integer is an error. |
| Rate provider input | Fixed HTTPS URL from config only, no query or credentials. No redirect. 10 s timeout covers the body. Body at most 1 MiB. Numbers stay text. `Rate` refuses zero, negatives, exponents, and more than 10 significant digits. Unknown codes are dropped. Fewer than 20 currencies, a future date, or a date outside the range refuses the answer. |
| Rate conversion | `bigint` only. A result outside the money range throws. |
| Public rate route | Range at most 120 days, IP budget, strong ETag, `public, max-age=900`. Errors are JSON with `nosniff`. |
| Service worker | No runtime cache, `/v1` denied for the navigate fallback. The stream fetch uses `cache: 'no-store'`. |
| Image pipeline | The input file is never uploaded. A canvas re-encode drops EXIF and GPS. `assertNoMetadata` checks the output. The blob URL is revoked on unmount. |
| XSS | File names are never used. No `innerHTML` or `dangerouslySetInnerHTML` in `apps/web/src`. Member and currency names render as React text. |
| CSP | Unchanged and strict. `img-src` adds `blob:` for photos only. No `unsafe-inline`, no `unsafe-eval`. |
| MinIO exposure | Ports 9000 and 9001 bind to `127.0.0.1`. The bucket is made with no public policy. |

## 6. Proof scripts

| Script | Shows |
|---|---|
| `upload-memory.mts` | S1: 60 stalled uploads from one IP hold 120 MiB with the shipped limits. |
| `rate-confirm.mts` | S3 (a) and S4 (b) on the core with the S4 change. |
| `rate-confirm-head.mts` | The same on the core of the reviewed commit `3cf5e54`. |

The scripts are not in the repository. They ran with `tsx` from `apps/api` and `packages/core`.

## 7. State of the findings

State of every finding after the fixes. Test names are the `it` names.

| ID | State | Change | Regression test |
|---|---|---|---|
| S1 | Fixed | New `upload` section in `config/limits.json` (`maxInFlight` 8, `maxInFlightPerIp` 2, `bodyDeadlineSeconds` 20, `busyRetrySeconds` 3), defaults in `packages/schema/src/limits.ts`. `security/upload-slots.ts` (a work gate with no queue, plus a count for each IP key) gives a slot before `readCapped`. No slot: 429 `rate_limited` with `Retry-After`, no body read. `readCapped` has a deadline (408 `attachment_timeout`) and reads into one array when `Content-Length` is at most 2 MiB. | `apps/api/test/routes/attachments.test.ts`: "answers 429 with Retry-After and reads no body byte when the process slots are full", "answers 429 for a second body of one IP, while another IP still uploads", "answers 408 for a body slower than the deadline, stores nothing, and frees the slot", "stores exactly the bytes that arrived when Content-Length is right or wrong". `limits-config.test.ts` keeps the file and the defaults in step. |
| S2 | Fixed | New cap `quota.maxInstanceAttachmentBytes` (default 10 GiB, `DEFAULT_MAX_INSTANCE_ATTACHMENT_BYTES` in `packages/schema/src/limits.ts`, `config/limits.json`). `maxInstanceStorageBytes` now counts event bytes only. The instance guard keeps both totals and has `assertCanStoreAttachment` for uploads. A full file store gives 413 `instance_full` for a new upload only. A full event store refuses pushes and creates, and uploads still work. Set both caps below the disk size together. | `apps/api/test/routes/attachments.test.ts`: "lets pushes of events continue when the file store is full, and refuses only uploads", "lets uploads continue when the event cap is full, and refuses only pushes", "refuses a new file when the instance is full, and keeps serving reads", "counts attachment bytes in the instance attachment cap". `limits-config.test.ts`: "reads the attachment cap and the rate band, and refuses a band of 1 or less (S2, S12)". |
| S3 | Fixed | The append path checks every new `provider` rate claim of a member event against the server table `fx_rates`: an applying `*.rate_confirmed`, and a `*.created` or `*.updated` that sets a provider rate in another currency. Core `providerRateClaim` finds the claim, core `checkProviderRate` runs `lockRate` and `rateIsFinal` and compares with `ratesEqual` and the rate date. API `sync/rate-check.ts` reads the table. A different rate gives result `invalid` with `RATE_MISMATCH`, no final rate gives `RATE_UNAVAILABLE` (422 `events_rejected`). Provisional and manual rates, stale confirmations, base currency, and worker posts are not checked. Batches hold create events only, so no confirmation hides in a batch. Rules: 04 Algorithms 4.7. | `packages/core/test/projection/rate-claims.test.ts`: "refuses another rate or another published day with RATE_MISMATCH", "claims for a rate confirmation that applies, with the date of the record". `apps/api/test/db/import-batch-and-rates.test.ts`: "refuses a made-up confirmed rate with RATE_MISMATCH and stores nothing of the push", "refuses a confirmation for a date the server has no final rate for", "does not check a stale confirmation, which changes nothing", "does not check worker posts (server caller)". |
| S4 | Fixed | Core applies a confirmation only when `base_version` equals the record version, and checks the rate date window (04 Algorithms section 4.5). | Core and reference model tests of the rate window (`RATE_DATE_IN_WINDOW`). |
| S5 | Fixed | The append path refuses an `attachment.added` with no ledger row of the same attachment ID and SHA-256 (`attachments/presence.ts`, under the group row lock). See the note below for the code. The web upload queue removes such a rejected event and puts the photo and its file back to `queued`. Then it uploads again and queues the same event. | `apps/api/test/attachments/gc.test.ts`: "refuses an event whose file was never uploaded, and stores nothing of the push", "refuses an event whose hash is not the one of the stored file", "refuses an event after the orphan clean up took the file, and takes it after a new upload", "answers a repeat of a stored event as a duplicate, even when the file is gone". `apps/web/test/attachments-queue.test.ts`: "uploads again and queues the same event when the server says the file is missing (S5)", "leaves an attachment.added refused for another reason as it is". |
| S6 | Fixed | Download sends `Cache-Control: no-store`. The client download fetch has `cache: 'no-store'`. | `attachments.test.ts`: "streams the file with the safe headers". `attachments-api.test.ts`: "downloadAttachment sends the token in a header, never in the URL". |
| S7 | Fixed | New optional `stream.maxPerIpPerGroup` (4) in `config/limits.json` and `DEFAULT_STREAM_LIMITS`: one IP key holds at most 4 streams of one group, so filling the 50 streams of a group needs 13 keys, not 3. The stream caps (`maxPerIp`, `maxPerIpPerGroup`) key IPv6 by its `/56` (`scanIpKey`), so one home line with a `/56` is one key, not 256. A refusal is `ip`, so the open token stays used (S8). Not done: a count for each device ID. The stream request carries no device ID, and a device ID is a free claim of the client, so it would bound nothing. The process cap of 2000 still falls to 100 or more keys; sync is not stopped (F3). | `apps/api/test/routes/stream.test.ts`: "caps the streams of one IP inside one group, and other IPs and groups still open (M3 review, S7)", "counts IPv6 streams by the /56 for the stream caps (M3 review, S7)", "ships a cap of 4 streams of one group for each IP (M3 review, S7)". `limits-config.test.ts` keeps the file and the defaults in step. |
| S8 | Fixed | The stream route gives the open token back only for `instance` and `closing`. | `apps/api/test/routes/stream.test.ts`: "keeps the open token used for a full group cap, so retries spend the IP budget", "keeps the open token used for a full IP cap", "gives the open token back for a full process". |
| S9 | Fixed | The poll that runs while the listener is down now reads, in the same chunked query, the token hash, the PIN hash, the delete mark, and the newest grant ID (`max(pin_grants.id)`, on the `(group_id, id)` index) of each open group. The hub keeps what its last check read. A group whose head or one of these changed is checked in full at once, so a rotation, a PIN change or removal, a grant dropped at the cap, or a delete closes the streams within `pollSeconds` (2 s), not `recheckSeconds` (30 s). A full check of every group on each poll was not taken: it costs one or two queries for each group every 2 s. | `stream.test.ts`: "without a listener, the poll closes a stream of a rotated link before the re-check (M3 review, S9)", "without a listener, the poll closes the streams of a revoked PIN grant (M3 review, S9)", "without a listener, the poll closes the stream whose grant an unlock at the cap dropped (M3 review, S9)", "without a listener, the poll leaves a stream open when nothing changed (M3 review, S9)". |
| S10 | Fixed | The repeat path calls `attachmentRowExists` after its put too, and deletes the object when the row is gone. | `attachments.test.ts`: "deletes the healed object when the row went away during the put". |
| S11 | Fixed | The S3 adapter clears its timer when the headers of a `get` arrive. The other calls keep the whole-request timeout. | `apps/api/test/storage/s3.test.ts`: "lets a download body run longer than the timeout once the headers are in", "still ends a request whose headers do not arrive in time". |
| S12 | Fixed | Plausibility band in the rate job (`apps/worker/src/rates/band.ts`, used by `job.ts` before every store). A quote whose ratio to the last stored day of the same currency (strictly before its date) is above `rateFetch.maxDailyMoveFactor` (default 1.5, new section in `config/limits.json`) or below its inverse is not stored. The worker logs `rate refused` with the currency code, the date, and the factor. The other quotes of the day are stored and the previous day stays. The first day of a currency has no band. A range is checked day by day, and a refused quote is never the reference of the next day. The job report has a `refused` count. A real jump is refused on every run until the operator raises the factor. | `apps/worker/test/rates-band.test.ts`: "keeps a quote that moves less than the factor, in both directions", "drops a quote that moves up or down by more than the factor, and keeps the others", "has no band for the first day of a currency", "checks a range day by day, and a refused day is not the reference of the next", "compares a corrected day with the day before it, not with itself", "stores a plausible day, refuses an implausible quote, keeps the previous day, and reports it", "refuses a latest rate against the last stored day, again on the next run", "uses the shipped default factor when none is given". |
| S13 | Fixed, not run | New one-shot service `minio-init` in `deploy/compose.yaml`: with the MinIO root login it makes the bucket, a policy for that one bucket (object get, put, delete; list, location, and create for the bucket), and the user `MINIO_APP_USER`. `config/api.env.example` and `config/worker.env.example` use that user. The root login is read only by `minio` and `minio-init`. `api` and `worker` wait for `minio-init`. The preflight service also refuses the placeholder app password. Never run: no Docker daemon and no MinIO were available. `docker compose config -q` passes with temporary env copies. | `tools/ci/test/deploy-config.test.ts`: "gives the API and the worker the bucket user, never the MinIO root user", "keeps the root login out of the api and worker services, and limits the policy to one bucket". |

Note on S5. The review proposed a 409 `attachment_missing` for the whole push. The fix uses the existing push contract instead: the event gets result `invalid` with the new push code `ATTACHMENT_MISSING`, so the push is a 422 `events_rejected`. Reason: a whole-request 409 is not a per-event verdict. The sync engine would keep the push pending and retry it, and the outbox of the group would stop. With a per-event result the engine marks only that event `rejected`, pushes the other events again, and the upload queue can find the event by its code.

Note on S3. A JSON restore replays old provider rates. On the server that made them it passes, because `fx_rates` keeps every day it served. On another server, or for days before its rate history, the restore stops with `RATE_UNAVAILABLE`. The restore cannot rewrite a rate source, so the fix accepts this; the operator can load more rate history.
