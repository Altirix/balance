# 02 Architecture

This document shows the system structure. [00 Decisions](00-decisions.md) is the source of truth.
Status: this file was checked against the code on 2026-12-05. [09 Application architecture](09-application-architecture.md) shows the application as built. A part that is designed but not built is marked "Planned, not built".

| Planned, not built | Where |
|---|---|
| Second rate provider (O5) | Sections 1, 9 |
| Server `/export` | Section 7 |

Related: [01 Features](01-features.md), [03 Data model](03-data-model.md), [04 Algorithms](04-algorithms.md), [05 User flows](05-user-flows.md), [06 Roadmap](06-roadmap.md), [07 Privacy](07-privacy.md).

## 1. System context

```mermaid
flowchart LR
  subgraph devices["Member devices"]
    d1["Phone browser"]
    d2["Laptop browser"]
  end
  pwa["Web PWA<br/>(apps/web)"]
  api["API<br/>(apps/api)"]
  worker["Worker<br/>(apps/worker)"]
  db[("PostgreSQL")]
  obj[("Object storage<br/>S3 or MinIO")]
  rates["Rate provider<br/>Frankfurter"]
  pay["Payment apps"]
  subgraph operator["Operator hardware (optional, never run)"]
    scanrt["Scan runtime<br/>Ollama, local vision model, GPU"]
  end

  d1 --> pwa
  d2 --> pwa
  pwa -->|"HTTPS, group token in header"| api
  api -->|"SSE"| pwa
  api --> db
  api --> obj
  api -.->|"scan only, internal network"| scanrt
  worker --> db
  worker -->|"daily fetch"| rates
  pwa -.->|"deep link only, no server call"| pay
```

| Element | Role | Decision |
|---|---|---|
| Member device | Runs the PWA. Keeps a full local copy of each group. | D02, F10 |
| API | Auth by group token. Accepts and serves events. Stores files. Serves the rate table. It never calls the rate provider. | D01, D06 |
| Worker | Posts recurring bills. Fetches rates. | D18, D12 |
| PostgreSQL | Event log and the tables around it (groups, grants, rates, file ledger, recurring bills). The server folds the group state from the log in memory (a cache with limits). It has no projection table. | D04 |
| Object storage | Attachment files. | D19 |
| Rate provider | Daily exchange rates. No key. Only the worker calls it. One provider (Frankfurter) is built. A second provider is planned (O5), not built. | D12 |
| Scan runtime | Optional. Runs a local vision model on the operator GPU (Ollama, OpenAI-compatible API). Reads receipt images. No key. No external call. Built as an overlay and an adapter, never run. | D20 |
| Payment apps | Opened by deep link on the device. The server never contacts them. | D22 |

## 2. Monorepo containers and dependencies

```mermaid
flowchart TB
  core["packages/core<br/>splits, balances, simplification,<br/>rates, roster, payment links,<br/>projection reducer, import"]
  schema["packages/schema<br/>Zod: event envelope, payloads, API,<br/>limits, ids, lists"]
  web["apps/web<br/>React, Vite, Workbox, Dexie"]
  apisvc["apps/api<br/>Hono, Drizzle"]
  wrk["apps/worker<br/>scheduler, rate fetcher"]

  schema --> core
  web --> core
  web --> schema
  apisvc --> core
  apisvc --> schema
  wrk --> core
  wrk --> schema
  wrk -->|"only @balance/api/store"| apisvc
```

| Rule | Value |
|---|---|
| `packages/core` | Pure functions. No I/O, no clock, no random. Inputs give outputs. |
| Projection reducer | Lives in `packages/core`. Client and server use the same reducer (D17). |
| `packages/schema` | Zod schemas and their types. Also runtime helpers: limits, id and text functions, fixed lists (currencies, categories). `core` imports it. It imports no workspace package. |
| Apps | Apps never import other apps. One exception: the worker imports the store entry of the API (`@balance/api/store`, database and append path only, no HTTP code). `apps/web` never imports `api` or `worker`. |
| Tests | Test code is looser. Worker tests import `@balance/api`. The e2e harness imports two worker source files by path. The lint rules name that path as the one allowed case. |
| Enforcement | `eslint.config.js`: `no-restricted-imports` for each `src` folder, rules that keep `core` free of I/O, clock, and random, and a rule against relative imports across package roots. `tools/ci/test/layering.test.ts` checks the allowed dependency graph in each `package.json`. |
| Worker and API | They share the database and one append path. They do not call each other. |

## 3. Client internal structure

```mermaid
flowchart TB
  ui["UI<br/>React screens"]
  cmd["Command layer<br/>validate with core and schema"]
  proj["Projection engine<br/>core reducer, in memory"]
  subgraph dexie["Local store (Dexie, IndexedDB)"]
    log[("events<br/>confirmed log")]
    outbox[("outbox<br/>pending events")]
    blobs[("blobs, attachments<br/>attachment files")]
    meta[("groups, meta, fx_rates, conflicts")]
  end
  sync["Sync engine<br/>push, pull, SSE"]
  sw["Service worker<br/>Workbox precache of the app shell"]
  net(["API"])

  ui -->|"user action"| cmd
  cmd -->|"new event"| outbox
  outbox --> proj
  log --> proj
  proj -->|"useLiveQuery"| ui
  sync -->|"push"| net
  net -->|"pull and SSE"| sync
  outbox --> sync
  blobs --> sync
  sync --> log
  sw -.->|"serves app shell offline"| ui
  sw -.-> net
```

| Part | Responsibility |
|---|---|
| UI | Renders the folded state. Reads it with `useLiveQuery` over the log and the outbox. Never writes the local store directly. |
| Command layer | Builds an event with envelope. Checks the schema and invariants with `core`. Writes the outbox only, in one Dexie transaction. |
| Projection engine | Folds the confirmed log by `seq`, in memory. Then folds pending outbox events in local order. It keeps the last state of up to 4 groups and folds only newer events. |
| Sync engine | Pushes the outbox in order. Pulls after the cursor. Listens to SSE. Uploads blobs. |
| Service worker | Precaches the app shell only (`js`, `css`, `html`, `svg`, `png`, manifest). It has no runtime cache and never answers `/v1`. It never sees the group token. Attachment files are kept in the Dexie `blobs` store, not by the service worker. |

| Local store (Dexie, version 4) | Role |
|---|---|
| `groups`, `meta`, `events`, `outbox` | Group row with token, device settings, confirmed log, pending events |
| `attachments`, `blobs` | File metadata and the local files with upload state |
| `fx_rates` | Cached provider rates, shared by all groups. Version 4 replaced the unused `rates` store. |
| `conflicts` | Conflict notices, with a `seen` flag for this device |
| Projection stores | Not built, and no longer declared. Client schema version 5 drops the six stores that version 1 declared. The state is folded in memory from `events`. See [03 Data model](03-data-model.md) section 6. |

## 4. Group token placement

Choice: the token is in the URL fragment. Format: `https://host/g#t=<token>&g=<groupId>`.

| Option | Sent to server in request line | In Referer | In proxy and access logs | Result |
|---|---|---|---|---|
| Path `/g/<token>` | Yes | Possible | Yes | Rejected |
| Query `?t=<token>` | Yes | Possible | Yes | Rejected |
| Fragment `#t=<token>` | No | No | No | Selected |

| Step | Action |
|---|---|
| 1 | The browser loads `/g`. The fragment stays on the device. |
| 2 | The app reads the token and stores it in IndexedDB. |
| 3 | The app removes the fragment with `history.replaceState`. This keeps the token out of browser history. |
| 4 | Each API call sends `Authorization: Bearer <token>`. |
| 5 | The API computes SHA-256 of the token and finds the group by hash (D01). |
| 6 | The "Share link" button rebuilds the full group link from IndexedDB. |

A 128-bit random token needs no slow hash. SHA-256 gives a direct index lookup.

### 4a. Group PIN and link rotation (D03, D26)

| Secret | Made by | On the device | On the server | Sent as |
|---|---|---|---|---|
| Group token | Device (128 bits) | `groups.token` in IndexedDB | SHA-256 in `groups.token_hash` | `Authorization: Bearer` |
| Group PIN | Member (6 to 12 digits) | Never stored | scrypt with salt in `groups.pin_hash` | JSON body of PIN calls only |
| PIN grant | Device (128 bits) | `groups.grant` in IndexedDB | SHA-256 in `pin_grants`, keyed by group and grant hash. The device ID is information only. | `X-Pin-Grant` header |

| Event | Effect |
|---|---|
| PIN set or changed | Every grant is revoked. The device that made the change keeps a new grant. |
| PIN removed | Every grant is revoked. The token alone opens the group. |
| Link rotated | The token hash is replaced in one transaction. The old token gets 401 at once. Every grant is revoked. The rotating device keeps a new grant. The group PIN budgets are refilled. |
| Right PIN on unlock | The grant of the request is added. It never replaces another grant, whatever device ID is sent. At `maxPinGrantsPerGroup` the oldest grant is dropped. |
| Any PIN check | One token from the PIN check budget of the IP and of the group. Nothing gives it back. |
| Wrong PIN | Also one token from the wrong-PIN budget of the IP and of the group. A right PIN gives this token back. |
| Push in flight during a rotation or PIN change | The push checks the token hash and the grant again under the group row lock. It gets 401 or `pin_required` and stores nothing. |

Limits of PIN requests. Values are in `config/limits.json`.

| Step, in order | Limit | Over it |
|---|---|---|
| 1 | `pushPerIp` and `pushPerGroup`. For `POST /unlock` the group part is an unlock bucket of its own. | 429 |
| 2 | A hash slot: `pinHashSlots.running` hashes at once, `pinHashSlots.queued` may wait | 429 at once, no budget used |
| 3 | `pinCheckPerIp`, `pinCheckPerGroup`: every request that runs scrypt | 429 |
| 4 | `pinAttemptPerIp`, `pinAttemptPerGroup`: wrong PINs | 429 |

The unlock bucket is not the push bucket of the group. So a stranger with the link cannot stop the sync of members (F3). The four PIN budgets fail closed. They never forget a bucket in use. When `maxTrackedKeys` buckets are in use, a new key gets 429.

| Setting in `config/api.env` | Default | Node server option |
|---|---|---|
| `API_REQUEST_TIMEOUT_SECONDS` | 30 | `requestTimeout` |
| `API_HEADERS_TIMEOUT_SECONDS` | 30 | `headersTimeout` |

These timeouts cover receiving the request. They do not end a live update stream (section 5i).

The recurring worker writes through the same append path with an explicit server caller. It has no client credential to check.

A device makes a new token or grant before the call. It saves it in `next_token` or `next_grant`, with `next_call_until`. A lost answer cannot lose the key. On the next 401 or 403 the device tries the saved pair. It keeps the pair when the server accepts it. A refusal drops the pair only in two cases:

| Case | Why it is safe |
|---|---|
| The check was sent after the server answered the call | The change has committed or never will. |
| The check was sent after `next_call_until` (60 s) | The call cannot still run. |

A check sent earlier may reach the server before the change commits. A rotation retry with the new token as Bearer is a no-op success.

"Leave group on this device" deletes the group row, log, outbox, and conflicts. It also deletes attachments and files by `group_id` (client schema version 3) and the sync lock row.

```mermaid
sequenceDiagram
  actor A as Member on device A
  participant DA as Device A
  participant API as API
  participant DB as Postgres
  participant DBB as Device B
  A->>DA: Get a new link
  DA->>DA: Make token N and grant G, save as next pair
  DA->>API: POST /groups/{id}/link, Bearer old token, grant, body N and G
  API->>DB: Lock group row, check token and grant, set token hash, delete grants, store G
  API-->>DA: 200 pin_set
  DA->>DA: Use N and G, outbox unchanged
  DBB->>API: Push with old token
  API-->>DBB: 401
  DBB->>DBB: Held, show paste field
  DBB->>API: Paste new link, GET /groups/{id} with N
  API-->>DBB: 403 pin_required
  DBB->>API: POST /groups/{id}/unlock, PIN and new grant
  API-->>DBB: 200
  DBB->>API: Push held outbox with N and grant
```

## 5. Sequence diagrams

### 5a. Open group link first time and select member

```mermaid
sequenceDiagram
  actor U as Member
  participant SW as Service worker
  participant App as Web app
  participant DB as IndexedDB
  participant API as API
  U->>App: Open group link with token in fragment
  SW-->>App: App shell from cache or network
  App->>App: Read token, replaceState removes fragment
  App->>DB: Save group token, create device ID if missing
  loop Until has_more is false
    App->>API: GET /v1/groups/{id}/events after cursor, Bearer token
    API-->>App: Event page and next cursor
    App->>DB: Store events, store cursor
  end
  App->>App: Fold the log with the core reducer
  App->>U: Who are you, list of members
  alt Member exists
    U->>App: Select member
  else New person
    U->>App: Enter name
    App->>DB: Outbox member.added
  end
  App->>DB: Save selected member for this group
  App->>API: Open SSE stream
```

### 5b. Add expense online

```mermaid
sequenceDiagram
  actor U as Member
  participant App as Web app
  participant DB as IndexedDB
  participant API as API
  participant PG as PostgreSQL
  participant D2 as Other device
  U->>App: Save expense
  App->>App: core computes shares, checks invariants
  App->>DB: One transaction writes the outbox
  App-->>U: Show expense as pending
  App->>API: POST /v1/groups/{id}/events with expense.created
  API->>API: Zod check, core recomputes shares
  API->>PG: Lock group, fold state, insert event, assign seq
  PG-->>API: Commit and NOTIFY group
  API-->>App: Accepted with seq
  App->>DB: Move event from outbox to log
  App-->>U: Show expense as synced
  API-->>D2: SSE message with new head seq
  D2->>API: GET /v1/groups/{id}/events after cursor
  API-->>D2: New events
```

### 5c. Add expense offline, then sync with idempotent retry

```mermaid
sequenceDiagram
  actor U as Member
  participant App as Web app
  participant DB as IndexedDB
  participant API as API
  participant PG as PostgreSQL
  Note over App: Device is offline
  U->>App: Save expense
  App->>DB: Outbox event with UUIDv7 id, state pending
  App-->>U: Show expense with offline badge
  Note over App: Signal returns
  App->>API: POST /v1/groups/{id}/events with pending events in order
  API->>PG: Insert events, assign seq, commit
  API--xApp: Response lost
  App->>DB: Event stays in state sending, retry with backoff
  App->>API: POST /v1/groups/{id}/events with same event ids
  API->>PG: Event id exists and payload hash matches
  API-->>App: Status duplicate with original seq
  App->>DB: Move events to log
  App->>API: GET /v1/groups/{id}/events after cursor
  API-->>App: Events from other devices
  App->>App: Fold again
```

### 5d. Conflict: two devices edit the same expense offline (D07)

```mermaid
sequenceDiagram
  participant A as Device A
  participant B as Device B
  participant API as API
  Note over A,B: Both see expense E at version 1. Both are offline.
  A->>A: expense.updated with base version 1
  B->>B: expense.updated with base version 1
  A->>API: Push
  API->>API: Current version 1 equals base. Store as version 2, seq 40
  API-->>A: Accepted
  B->>API: Push
  API->>API: Current version 2 differs from base 1. Store as version 3, seq 41, conflict true
  API-->>B: Accepted with conflict flag
  API-->>A: SSE new head
  A->>API: Pull
  API-->>A: Event seq 41
  Note over A,B: B wins as last writer by seq. Log keeps both versions.
  A->>A: Notice: lost fields with both versions, Restore other version
  B->>B: Notice: your version is now shown, See both versions
  opt Member prefers version 2
    A->>API: entity.rolled_back to event seq 40
  end
```

"Last writer" means the higher server `seq`. Client clocks are not used for ordering.

| Conflict rule (D07) | Value |
|---|---|
| Unit | The whole entity. Events carry the full state. No field merge. |
| Who gets a notice | Only devices that made one of the two changes. See [05 User flows](05-user-flows.md) section 3l. |
| Decided on | The device, after each pull (`sync/conflict-analysis.ts`). The server only sets the flag. |
| Rate confirmation | Never conflicts. A confirmation that a later edit made stale is refused, dropped without a notice, and planned again (D13). |

### 5e. Rollback (D05)

```mermaid
sequenceDiagram
  actor U as Member
  participant App as Web app
  participant API as API
  participant PG as PostgreSQL
  participant D2 as Other device
  U->>App: Open activity log of expense E
  App-->>U: Versions from log
  U->>App: Restore version from event X
  App->>App: core replays E up to event X
  App->>App: New event entity.rolled_back with target X and base version
  App->>API: POST /v1/groups/{id}/events
  API->>PG: Check X belongs to E and to this group
  API->>PG: Insert event, apply restored state as new version
  API-->>App: Accepted with seq
  API-->>D2: SSE new head
  Note over PG: No event is deleted. A rollback can be rolled back.
```

### 5f. Recurring bill posting by worker with catch-up (D18)

```mermaid
sequenceDiagram
  participant W as Worker
  participant PG as PostgreSQL
  participant API as API
  participant D as Devices
  loop Every tick, default 15 minutes
    W->>PG: Select due bills from the partial index, page by page
    loop Each bill
      W->>W: core lists occurrence dates from next_due to today in group time zone
      loop Each missed occurrence date
        W->>W: core finds active members on date, computes shares
        W->>PG: Append expense.created by the push path, author system, with bill id and occurrence date
        Note over PG: Event ID and unique bill id and occurrence date block a double post
      end
      W->>PG: Set next_due to next date, commit
    end
    PG-->>API: NOTIFY group
    API-->>D: SSE new head
  end
```

| Rule | Value |
|---|---|
| Catch-up limit | 400 occurrences for each bill in one tick. The rest post on the next tick. |
| Day 31 | Clamps to month end. See [04 Algorithms](04-algorithms.md). |
| Paused bill | No posts. No catch-up for the paused interval. |
| Foreign currency bill | Uses the stored rate for the occurrence date. |
| Event | `expense.created`, ID and expense ID derived from group, bill, and run date. `client_ts` is the run date at 00:00 UTC, so a retry makes the same event. |
| Lock | A worker takes an advisory lock for each bill, then the group row lock of the push path. Two workers never post the same bill at once. |
| Already posted | A stored event ID (same or edited bill, I03) or a stored run date (I13) means skip. |
| Failure | A core error stops that bill at that run. It is logged by code only. Other bills and groups go on. |
| Settings | `config/worker.env`: tick interval, batch size, health file. |

**Rate plausibility band (M3-14 S12).** The rate job checks every published quote before it stores it.

| Question | Answer |
|---|---|
| What is compared? | The new rate against the last stored day of the same currency, strictly before the new day. |
| What is refused? | A ratio above `rateFetch.maxDailyMoveFactor` (default 1.5), or below its inverse. |
| What happens then? | The quote is not stored and the previous day stays. The worker logs `rate refused` with the currency code, the date, and the factor. The other quotes of the day are stored. |
| First day of a currency? | No band. |
| A range of days? | Checked day by day. A refused quote is not the reference of the next day. |
| A real jump, for example a devaluation? | It is refused on every run until the operator raises the factor. Raise it, wait one run, set it back. |

### 5g. Attachment upload with offline blob queue (D19)

```mermaid
sequenceDiagram
  actor U as Member
  participant App as Web app
  participant DB as IndexedDB
  participant API as API
  participant S3 as Object storage
  U->>App: Add photo to expense
  App->>App: Resize to 1600 px WebP, re-encode drops EXIF
  App->>DB: Blob in state queued with SHA-256
  App->>DB: Outbox attachment.added, blocked on blob
  Note over App: Offline. Blob and event wait.
  App->>API: PUT /v1/groups/{id}/attachments/{attId}, raw body, X-Attachment-Sha256
  API->>API: Auth and PIN grant, upload rate bucket
  API->>API: Take a body slot of the process and of the IP, else 429
  API->>API: Read body in chunks, stop at 2 MiB or at the deadline (408)
  API->>API: Magic bytes, SHA-256, no metadata, size at most 1600
  API->>API: Short transaction: lock group, recheck token, quota, ledger row
  API->>S3: Put object under group id and attachment id
  API-->>App: 201 Created, or 200 if same id and hash exist
  App->>DB: Blob state uploaded
  App->>DB: Release attachment.added
  App->>API: POST /v1/groups/{id}/events
  API->>API: Ledger row with the same attachment ID and SHA-256 exists
  API-->>App: Accepted with seq, or invalid ATTACHMENT_MISSING
```

**Order: upload first, then the event.** The event `attachment.added` names the attachment ID. A member who reads the event must be able to download the file. The app releases the event only after the upload returned 200 or 201. If the app closes between the two steps, the file has no event. That file is an orphan. The worker function `collectOrphanAttachments` deletes an orphan after a grace time of 24 hours. The grace time is long on purpose. A device that was offline may push its event much later.

| Queue rule | Detail |
|---|---|
| Offline | The queue makes no attempt and sets no timer. A photo never reads `uploading` while offline, so a reload cannot leave it there. |
| Start | `kickUploads` runs when the sync engine starts for a group (once for each group), after a photo is picked, and after each pull. A tab left with a photo in `uploading` is reset to `queued` first. |

**File check on push (M3-14 S5).** A push refuses an `attachment.added` when the server does not hold its file. That is: no ledger row of the group has its attachment ID and its SHA-256. This happens when the event comes more than 24 hours after the upload. The clean up has then taken the file. The check runs under the group row lock, the same lock the clean up takes.

| Step | What happens |
|---|---|
| Push | The event gets result `invalid` with code `ATTACHMENT_MISSING`. The push is atomic, so it is a 422 `events_rejected` and the other events are `aborted`. The sync engine pushes them again without this event. |
| Outbox | The event becomes `rejected` with code `ATTACHMENT_MISSING`. |
| Upload queue | On its next run (after the pull), the queue removes that outbox row and puts the photo and its file back to `queued`. |
| Upload again | The file goes up again. Then the queue adds the same event (same ID) to the outbox again. |
| No file on the device | The photo fails as `missing_file`, as any queued photo without a file does. |

**Removal rule.** `attachment.removed` does not delete the object. The log keeps the event, and a rollback can bring the attachment back (6b). The object goes only when the group is deleted (delete by prefix `<groupId>/`). A removed attachment still counts in the group quota.

**Upload checks, in this order.** Each refusal stores nothing.

| Step | Rule | Answer |
|---|---|---|
| Auth | Group token and, when a PIN is set, the PIN grant. The group in the path is the group of the token. | 401 (one body for every failure), 403 `pin_required` |
| Rate | Own buckets `uploadPerIp` and `uploadPerGroup`. They are not the push buckets, so photos cannot lock out sync (F3). | 429 |
| Attachment ID | Lower-case UUIDv7. | 400 |
| Type | `Content-Type` is `image/webp` or `image/jpeg`. Nothing else. | 415 `unsupported_media_type` |
| Hash header | `X-Attachment-Sha256` is 64 lower-case hex digits. | 400 |
| Body slot | One slot of the process (`upload.maxInFlight`) and one slot of the client IP (`upload.maxInFlightPerIp`). With no free slot the body is not read at all. The slots are given back when the request ends (M3-14 S1). | 429 `rate_limited` with `Retry-After` |
| Size | At most 2 MiB (`MAX_ATTACHMENT_BYTES`). Counted while the body streams. `Content-Length` is a hint only. When it is at most 2 MiB, the body goes into one array of that size, so there is no second copy. | 413 `attachment_too_large` |
| Deadline | The whole body arrives within `upload.bodyDeadlineSeconds`. A slower body is cancelled and frees its slot. | 408 `attachment_timeout` |
| Magic bytes | The first bytes match the declared type. | 422 `attachment_invalid` |
| Hash | The SHA-256 the server computes equals the header. | 422 `attachment_hash_mismatch` |
| Metadata | An allowlist scan: the file may hold picture data only. EXIF, XMP, ICC, comments, thumbnails, other chunks, and bytes after the end are refused. | 422 `attachment_has_metadata` |
| Structure and size | The file is whole. The width and height read from its header are at most 1600. | 422 `attachment_invalid`, `attachment_dimensions` |
| Recheck | Under the group row lock: the token, and the PIN grant, still open the group. The body can arrive after a link rotation or a PIN change (M2-14 R2). | 401, 403 |
| Same ID | Same hash: nothing changes, answer 200 (a missing object is put again, then the row is checked as on a new upload). Other hash: the first file stays. | 200, 409 `attachment_conflict` |
| Quota | Per group: file count and bytes. Instance: attachment bytes, a cap of its own (M3-14 S2). | 413 `quota_exceeded`, 413 `instance_full` |
| Store | Put the object. If this fails, the ledger row is deleted again. If the row is gone after the put (group deleted, clean up), the object is deleted again (M3-14 S10). | 503 `storage_unavailable`, 401 |

The object key is `<groupId>/<attachmentId>`. Both parts are validated UUIDs, never user text. Every storage adapter also refuses any key that is not letters, digits, `_`, `-`, and `/`.

**Storage port.** A small interface (`put`, `get` as a stream, `head`, `delete`, `deleteByPrefix`) with three adapters. S3 compatible: MinIO, signed with SigV4 by the API itself (`node:crypto` and `fetch`, no dependency). For `get`, its 30 second timer stops when the response headers arrive. So a slow reader of a download is not cut. The client abort ends that body (M3-14 S11). Filesystem: single box self-hosting. Memory: tests and development. The ledger table `attachment_objects` (one row for each file) is where quota is counted. It is written before the object and deleted again if the put fails. So two uploads of one ID never both write the object. The object store is never called while the group row is locked.

**Download.** `GET /v1/groups/{id}/attachments/{attId}` streams the object. The group comes from the token, so a file of another group cannot be reached. Headers: the stored `Content-Type`, `X-Content-Type-Options: nosniff`, `Content-Disposition: inline; filename="attachment.webp"` (a fixed name), `Cache-Control: no-store`, and `Content-Security-Policy: default-src 'none'; sandbox`. The token is never in the URL. The app fetches with headers and `cache: 'no-store'`, and shows a blob URL. No HTTP cache keeps the photo, because "Leave group" cannot clear that cache (M3-14 S6). The app keeps its own copy in IndexedDB.

**Limits** (`config/limits.json`):

| Key | Default | Meaning |
|---|---|---|
| `quota.maxAttachmentsPerGroup` | 500 | Files in one group. |
| `quota.maxAttachmentBytesPerGroup` | 52428800 | Attachment bytes in one group (50 MiB). Apart from `maxGroupStorageBytes`, which counts events. |
| `quota.maxInstanceStorageBytes` | 10 GiB | Counted event bytes on the instance. Approximate. Over it: a create or a push that adds events gets 413 `instance_full`. Uploads still work. |
| `quota.maxInstanceAttachmentBytes` | 10 GiB | Attachment file bytes on the instance (M3-14 S2). Approximate. Over it: a new upload gets 413 `instance_full`. Pushes still work. Set both instance caps below the disk size together. |
| `MAX_ATTACHMENTS_PER_OWNER` | 5 | Photos on one expense or settlement. Fixed in `packages/schema/src/limits.ts`, not in the file. The append path refuses a sixth `attachment.added` (`ATTACHMENT_LIMIT`). A removed photo frees a place. The web picker has its own copy of the number (`MAX_PHOTOS_PER_OWNER`); it should import the shared one. |
| `rate.uploadPerGroup`, `rate.uploadPerIp` | 30 and 60 for each minute | Upload buckets. Downloads use the pull budgets in their own group bucket. |
| `upload.maxInFlight` | 8 | Bodies read at once in one API process. With 2 MiB each, about 16 MiB. |
| `upload.maxInFlightPerIp` | 2 | Bodies read at once for one client IP (an IPv4 address or an IPv6 /64). |
| `upload.bodyDeadlineSeconds` | 20 | Most seconds for one body. Then 408. |
| `upload.busyRetrySeconds` | 3 | `Retry-After` of the 429 for a full slot. |

### 5h. Receipt scan (D33 on the device, D20 on the server)

**On-device reader (D33, default).** The browser reads the photo. Tesseract compiled to WebAssembly runs in a worker and finds the text lines. Then `parseReceiptText` in core makes the same draft as the server scan. So the review screen is the same. No request carries the photo. English only at first.

| Part | Detail |
|---|---|
| Files | `/ocr/<version>/`: `engine.js` (63 KB, the `tesseract.js` loader), `worker.min.js` (111 KB), a core build `tesseract-core-simd-lstm.wasm.js` or `tesseract-core-lstm.wasm.js` (3.9 MB, the device picks), and `eng.traineddata.gz` (2.95 MB, the integer English model). About 7 MB on first use. All from the app origin. No CDN. |
| Build | `apps/web/ocr-assets.ts` copies the files from `node_modules` into the build (and serves them in `vite dev`). The build stops if the `tesseract.js` version is not `OCR_VERSION`, or if a file does not match its pinned SHA-256 in `OCR_FILES`. |
| Load | Lazy. Not in the main bundle and not in the precache. The first scan fetches the files, with progress, into Cache Storage (`balance-ocr-<version>`). The device hashes each file and refuses a mismatch before it enters the cache. The service worker has a `CacheFirst` route for the same origin and the version folder only. Later scans work offline. |
| Worker | `createWorker` with `workerPath`, `corePath`, `langPath` on the app origin, `workerBlobURL: false`, `cacheMethod: 'none'`. One worker. It ends after 30 s idle, on cancel, on a timeout (2 minutes), and when the member leaves the screen. |
| Security policy | `script-src 'self' 'wasm-unsafe-eval'`, `worker-src 'self'`, `connect-src 'self'`. Full text below. No `unsafe-eval`, no `blob:` for scripts or workers. |

The content security policy, set once in `config/security-headers.caddy` (read by the e2e harness too):

```text
default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'
```

`'wasm-unsafe-eval'` lets the engine compile its WebAssembly. It does not allow `eval()` or `new Function()`. A test asserts the exact text (`apps/web/test/csp.test.ts`).

**Server scan (D20, optional).** The rest of this section.

M5 is closed. The API and operator files (units M5-01, M5-02, M5-03, M5-09, M5-10, M5-15) are built. **Never run against a real model**: the work machine has no GPU. The web scan screens (capture, progress, review, failure messages) and item assignment are built in `apps/web`. The on-device reader (D33) is the default path. The server scan is optional.

The scan is a job. The client polls the job status. The API holds no request open during inference.

```mermaid
sequenceDiagram
  actor U as Member
  participant App as Web app
  participant API as API
  participant Q as Scan queue (memory)
  participant SR as Scan runtime (local GPU)
  App->>API: GET /v1/scan/status
  API-->>App: enabled true or false
  U->>App: Tap Scan receipt
  App->>App: Resize image, drop EXIF
  App->>API: POST /v1/groups/id/scan with image
  API->>API: Token and grant, IP budget, type, size, queue and quota check
  API->>API: Read body, magic bytes, no metadata, pixel limits
  API->>Q: Add job with image in memory
  API-->>App: 202 with job id, status queued
  loop Every 2 seconds until done
    App->>API: GET /v1/groups/id/scan/jobId
    API-->>App: queued, running, done, or failed
  end
  Q->>SR: System message with rules, user message with the image only
  SR-->>Q: Items, tax, tip, total as JSON text
  Q->>Q: Drop image. Strict check, text clean up, minor units, sum check
  API-->>App: Status done with draft and warnings
  API->>Q: Delete job data at the first read
  App-->>U: Review screen, then assign items
```

| Part | Where | Rule |
|---|---|---|
| Config | `config/scan.env` (process env), `scan` section of `config/limits.json` | `SCAN_RUNTIME_URL` set means on. No default runtime. Only the operator sets the URL. |
| Routes | `apps/api/src/routes/scan.ts` | Section 7 has the table. With scan off, the job routes do not exist and answer 404. |
| Upload checks | `scan/image.ts`, `http/capped-body.ts` | Same order as an attachment upload. JPEG, PNG, or WebP by magic bytes. No metadata. Size counted while the body streams. Body slots and a deadline. |
| Job table | `scan/service.ts` | Memory only. A fair queue: one list for each client IP key, taken in turn, so a new client waits behind at most one job of each other client. `SCAN_CONCURRENCY` runs at once, `SCAN_QUEUE_LENGTH` wait. A timer ends a job at `SCAN_TIMEOUT_SECONDS`. A group delete or a link rotation drops every job of the group at once (`dropGroup`). `dropGroup` also leaves a short marker (kept `scan.jobTtlSeconds`). An upload takes a drop mark before its auth. When the group was dropped after that mark, `submit` refuses it with the uniform 401, so an upload still streaming at the delete or rotation queues no job. |
| Runtime adapter | `scan/runtime.ts` | OpenAI-compatible `POST {url}/chat/completions` with an image part. No redirect. Response read up to 256 KiB. A 400, 415, or 422 to the JSON schema `response_format` gets one retry without it, for that call only. The adapter keeps the switch for later calls only when the error body names `response_format` or `json_schema`. |
| Prompt and schema | `scan/prompt.ts`, `packages/schema/src/scan.ts` | Rules in the system message. The user message holds the image only. Output checked by a strict Zod schema. |
| Draft | `scan/output.ts` | Integer minor units through `parseDecimalMinor`. Text cleaned. Sum check gives warnings, never a failure. A difference out of the money range gives the warning without `difference_minor`. A line at least `SCAN_OUTLIER_FACTOR` (100) times the median of the other lines gets `item_amount_outlier` (core `outlierItemIndexes`); the on-device reader adds the same warning. The service parses the whole job answer with `ScanJobResponse` before it stores it; a failed parse is `bad_output`. |

| Budget | Value | Answer when it is hit |
|---|---|---|
| Per group, per day | `scan.perGroupPerDay` (20) | `429 scan_quota_exceeded` with `Retry-After` |
| Per IP | `scan.perIp` (20 each hour) | `429 rate_limited` with `Retry-After` |
| Jobs that wait or run | `scan.maxActiveJobsPerIp` (1), `scan.maxActiveJobsPerGroup` (2) | `429 rate_limited` with `Retry-After`, before the body is read |
| GPU time per IP | `scan.gpuSecondsPerIp` (600 seconds each hour). Each job takes the seconds it ran when it ends. | `429 rate_limited` with `Retry-After`, before the body is read |
| Image bodies at once | `scan.maxInFlight` (4), `maxInFlightPerIp` (1) | `429 rate_limited`, before the body is read |
| Queue | `SCAN_QUEUE_LENGTH` (8) and `scan.maxRetainedJobs` (200) | `503 scan_busy` with `Retry-After` |
| Inferences at once | `SCAN_CONCURRENCY` (1) | Jobs wait in the queue |
| Time for one scan | `SCAN_TIMEOUT_SECONDS` (90) | Job ends as `failed`, reason `timeout` |
| Image | 2 MiB, 4096 px a side, 8 megapixels | `413 scan_image_too_large`, `422 scan_image_dimensions` |
| Receipt size (item split) | `MAX_RECEIPT_ASSIGNEE_ENTRIES` (2,000 member entries over all lines). Checked on create, update, and `expense.items_assigned`. | The event is invalid, code `RECEIPT_TOO_LARGE`. The assign screen sends no tap over the cap. |
| Receipt work | `rate.receiptWorkPerGroup` and `rate.receiptWorkPerIp` (40,000 units a minute each). An assignment costs the entries of its receipt, at least 1. | `429` with `Retry-After`. Nothing of the push is applied. |

The scan budgets of a client are keyed by IP: requests, body slots, active jobs, and GPU seconds. They key IPv6 by its `/56`, not its `/64`. A home line often gets a `/56`. Other budgets keep the `/64`.

A job that runs past the timeout ends as `failed`. The member then types items by hand. If scan is off, the app hides the scan button.

| Memory rule | Detail |
|---|---|
| Image | Held while the job is queued or running. Dropped when the inference ends, whatever the result. |
| Draft | Held until the first read of a finished job, or `scan.jobTtlSeconds` (600) after the job was made. Then the job is gone. |
| Not stored | No database row, no object storage, no log line holds an image, a draft, or a model answer. The log has the reason code of a failed job only. |
| Restart | A restart loses all jobs. The app shows a failed scan. |
| Several API processes | A job is only in the process that took it. Run **one** API process, or route a client to one process. There is no shared queue. See [deploy README](../deploy/README.md). |

The app learns that the scan exists from `GET /v1/scan/status` (no auth, per IP budget). It answers `{"enabled": false}` or `{"enabled": true, "max_image_bytes", "max_image_side", "scans_per_group_per_day"}`. The group read has no scan field. The scan routes are not mounted when the scan is off.

Hostile receipts. A receipt can carry text that tries to steer the model. The controls are outside the model:

| Control | Effect |
|---|---|
| System message and image apart | The rules are in the system message. The user message has the image and no text of ours. |
| Strict schema | An extra key, a wrong type, or too many items makes the job `failed` with `bad_output`. Only the first JSON object of an answer is read. |
| Integer money | Amounts are decimal text read digit by digit. Symbols, formulas, exponents, and too many digits are warnings. |
| Text clean up | No control, bidi, or zero width characters. At most 200 characters. The text is shown as text only. |
| No action | The answer is never run, never fetched, and never sent on. The API calls only the runtime of the operator. |
| Draft only | The user reviews and edits the draft. Only the saved expense becomes an event. |

The shape of the draft is in `ScanDraft` in `packages/schema/src/scan.ts`:

| Field | Meaning |
|---|---|
| `currency` | The currency of the receipt when the model named a known code, else the group currency |
| `items[]` | `name` (cleaned), `quantity` (whole, 1 to 99), `unit_minor` (or null), `line_minor` (the amount to split, never negative) |
| `tax_minor`, `tip_minor`, `discount_minor` | Integer minor units, 0 when the receipt has none. A discount is positive. |
| `tax_included` | True when item prices already contain the tax. The model says so, else the sum check tells. Absent when unknown (warning `tax_included_unknown`). |
| `service_minor` | A service charge, apart from the tip. Absent when none. |
| `total_minor` | The printed total, or null |
| `warnings[]` | Codes such as `total_mismatch` (with `difference_minor`), `total_missing`, `item_price_invalid`, `item_amount_outlier` (with `index`), `currency_differs` |

The scan draft is not an event. Only the saved expense goes into the log.

### 5i. Live update stream (D08)

The stream tells a device that the group head moved. It never carries event data. The device then pulls from its own cursor. So the pull route stays the one place that returns data and checks auth and limits.

```mermaid
sequenceDiagram
  participant B as Device B
  participant API as API process
  participant L as Shared listener
  participant PG as PostgreSQL
  participant W as Worker or device A
  B->>API: GET /v1/groups/{id}/stream, Bearer token, X-Pin-Grant
  API->>API: Auth, open budget, stream caps
  API-->>B: retry hint, ready with heartbeat_seconds, head seq 40
  B->>B: Head 40 equals the cursor, no pull
  W->>PG: Append events in one transaction with pg_notify of group id and seq
  PG-->>L: Notice after the commit
  L->>API: Check this group again
  API->>PG: Read the group row and the grants of its streams
  API-->>B: head seq 41
  B->>API: GET /v1/groups/{id}/events after 40
  API-->>B: Event 41
  loop Every heartbeat
    API-->>B: Comment line
  end
  Note over W,PG: A member gets a new link. The rotation sends a notice too.
  PG-->>L: Notice
  API->>PG: Read the group row
  API--xB: Token no longer matches, close the stream
  B->>API: Pull with the old token
  API-->>B: 401
  B->>B: Held, show paste field
```

| Rule | Value |
|---|---|
| Path | `GET /v1/groups/{id}/stream` |
| Auth | `Authorization: Bearer` and `X-Pin-Grant`, as for a pull. Never in the URL. |
| Client | `fetch` with a stream reader. `EventSource` cannot send headers. |
| First blocks | `retry: <ms>`, then `event: ready` with `heartbeat_seconds`, then `event: head` with `{"seq": n}` |
| Later blocks | `event: head` when the head moves. A comment line at each heartbeat. |
| Resume | Every new stream starts with the current head. The device compares it with its own cursor. |
| Notice source | The append path calls `pg_notify` inside its transaction. Client pushes and worker posts both use it. |
| Notice payload | `<group id>:<seq>` only |
| Listener | One shared Postgres connection with `LISTEN` for each API process. Never one for each stream. |
| Listener down | The API reads the head, token hash, PIN hash, delete mark, and newest grant ID of open groups every `pollSeconds`. A group where one of them changed is checked at once. Tests on PGlite use its `LISTEN` or this poll. |

Revocation. A stream holds the hashes of its token and grant. Each check reads the group row and the grants that its streams showed.

| Trigger of a check | Effect |
|---|---|
| A notice for the group | Includes link rotation, PIN set, change or removal, unlock, and purge. Each sends a notice. |
| Every `recheckSeconds` | All open groups, one at a time |
| The poll, while the listener is down | Groups whose head, token, PIN, delete mark, or newest grant changed. A rotation or a PIN change closes streams within `pollSeconds`. |
| A new stream | Its own group, once, to close the gap after auth |
| Token no longer matches, grant gone, group gone, or group marked deleted | The stream closes |
| The check fails with a database error | The streams of that group close (fail closed) |
| `maxLifetimeSeconds` passed | The stream closes. The device opens a new one with full auth. |

Limits of streams. Values are in the `stream` section of `config/limits.json`.

| Key | Default | Over it |
|---|---|---|
| `maxPerGroup` | 50 | 429 with `Retry-After` of `busyRetrySeconds` |
| `maxPerIp` | 20 | 429 |
| `maxPerIpPerGroup` | 4 streams of one group from one IP key | 429. One link holder alone cannot fill a group. |
| `maxPerInstance` | 2000 for each API process | 429 |
| `openPerIp` | 60 opens in 60 s | 429. Its own bucket, never the pull budget. |
| `heartbeatSeconds` | 25 | |
| `recheckSeconds` | 30 | |
| `pollSeconds` | 2 | Used only while the listener is down |
| `retrySeconds` | 3 | The retry hint |
| `busyRetrySeconds` | 30 | |
| `maxLifetimeSeconds` | 3600 | |

The stream caps key IPv6 by its `/56`, as the scan budgets do. The open budget keeps the `/64`.

A full stream cap never stops sync. The device pulls on its timer instead (F3).

Memory. A stream is a small record with its queue. Three shared timers run only while a stream is open. A client that stops reading is closed after 16 queued blocks. A disconnect drops everything at once.

Request timeout. Node applies `requestTimeout` only to receiving the request. A stream is a GET with no body, so the timeout does not end it. A test on a real Node server proves this.

| Client rule | Value |
|---|---|
| When open | The engine runs, the tab is visible, the device is online, and access works |
| On a head above the cursor | One pull. Notices in a burst wait for the run in flight and fold into one pull. |
| Stream ends or breaks | Timer pull every 60 s while visible. A new stream after the retry hint, or with backoff. |
| Stream ends after it opened | One pull at once. It catches up and finds a 401 or a 403. |
| 401 or 403 on open | One pull, which shows Held or asks for the PIN, like any pull |
| 429 on open | Wait for `Retry-After`. No pull. |
| No block for two heartbeats and 10 s | The engine drops the stream and opens a new one |
| Service worker | It has no runtime cache and never answers `/v1`. The fetch also uses `cache: no-store`. |

### 5j. Group delete and inactive group retention (D27, O3)

A member deletes a group for everyone. The worker deletes a group with no member activity for 24 months, after a warning. Both use one purge order. A crash at any step leaves nothing readable. The next run finishes the job.

```mermaid
sequenceDiagram
  participant A as Device A (deletes)
  participant API as API
  participant DB as PostgreSQL
  participant OS as Object storage
  participant B as Device B (online)
  participant C as Device C (offline)
  A->>API: POST /v1/groups/{id}/delete {confirm_name}
  API->>DB: lock group row, check token and grant, compare name
  API->>DB: set deleted_at, write tombstone, notify (one transaction)
  DB-->>B: notice, stream re-checks and closes
  API->>OS: delete prefix {groupId}/
  API->>DB: delete all rows of the group (one transaction)
  API->>OS: delete prefix again
  API->>DB: delete group row
  API-->>A: 200 {deleted: true}
  A->>A: clear local data, show "This group was deleted"
  B->>API: stream reopen or pull
  API-->>B: 410 group_deleted
  B->>B: clear local data, show "This group was deleted"
  C->>API: push pending expense (back online)
  API-->>C: 410 group_deleted
  C->>C: drop outbox and data, show "This group was deleted"
```

| Step | What happens | After a crash here |
|---|---|---|
| 1 | Under the group row lock: `deleted_at = now()`, tombstone row written, notice sent | Every route answers 410. The worker finishes steps 2 to 5. |
| 2 | Delete every object under `<groupId>/` | Same |
| 3 | Delete every row of the group in every table in one transaction. The group row stays marked. | Same |
| 4 | Delete the object prefix again, for an upload that was reserved before step 1 | Same |
| 5 | Delete the group row. Only the tombstone is left. | Done |

Rules of the member delete.

| Rule | Value |
|---|---|
| Auth | Group token, and the grant when the group has a PIN. Checked again under the row lock. |
| Confirmation | `confirm_name` must match the current group name. The compare folds spaces and case (`groupNameConfirms`). Wrong name: 422 `confirmation_mismatch`, nothing changed. |
| Rate limit | `groupDeletePerGroup` 5 an hour, `groupDeletePerIp` 10 an hour |
| Store failure in steps 2 to 5 | The answer is still 200. The group is marked, so it is gone for every client. The worker finishes the purge. |
| Export | The dialog links to the export first. Changes of this device that are not sent are lost; the dialog counts them. |

The tombstone (`deleted_groups`) keeps two SHA-256 hashes: the group ID and the last token. It has no date and no content.

| Request after the delete | Answer |
|---|---|
| Any group route with the last token | 410 `group_deleted`. Not counted as a failed auth. |
| Any group route with an older token or a wrong token | 401, as before |
| `POST /groups` with the deleted group ID, or with its last token | 409 `group_exists`, as for an ID in use. No one can create the same group ID again, and the answer does not tell that the group was deleted. |
| `POST /groups/{id}/link` to the last token of a deleted group | 409 `token_in_use`. That token keeps answering 410 for late devices. |
| A wrong token from an IP over its failed-auth budget | 429 before the tombstone is read. |
| Open stream | Closes at the notice (section 5i). A reopen gets 410. |

The device can get 410 `group_deleted` from a pull, a push, a stream open, or the delete itself. Then it runs "Leave group on this device" for that group and clears its last used currency. It shows "This group was deleted". Other groups on the device stay.

Retention (O3). Values are in the `retention` section of `config/limits.json`.

```mermaid
stateDiagram-v2
  [*] --> Active
  Active --> Warning: no member activity for inactiveMonths minus warningDays
  Warning --> Active: member event or "Keep group"
  Warning --> Deleted: warning on record for warningDays and inactiveMonths passed
  Deleted --> [*]
```

| Counts as activity | Does not count |
|---|---|
| An accepted event with `author_kind = member` | Reads: pull, stream, GET group, downloads |
| "Keep group" (`POST /groups/{id}/keep`) in the warning period | Recurring posts by the worker (`author_kind = worker`) |
| | A rejected or duplicate push |

| Retention rule | Value |
|---|---|
| Clock | Database `now()` only |
| Planned date | The later of `last_activity_at + inactiveMonths` and `retention_warned_at + warningDays`, in UTC. `GET /groups/{id}` returns it as `deletion_planned_on` in the warning period, else null. |
| Never on one reading | A group is deleted only when its warning was recorded at least `warningDays` before. The first tick that sees a long idle group only warns. |
| Clock check | When the database clock and the worker clock differ by more than `maxClockSkewSeconds`, the job skips the tick. A warning time in the future is cleared (null). The warn step of the same tick records it again only for a group in the warning period. |
| Due share | When at least 5 groups and more than `maxDueSharePercent` percent (default 10) of the live groups are due at once, the tick deletes none and logs `due_share`. A clock that jumped ahead makes many groups due together. 100 turns the check off. |
| Cap | `maxDeletesPerTick` groups for each tick, unfinished purges first |
| Switch | `retention.enabled` in `config/limits.json` and `GROUP_RETENTION_ENABLED` in `config/worker.env` |

When `deletion_planned_on` is set, the app shows a banner with a "Keep group" button. The text is "This group will be deleted on DATE unless someone adds an entry".

## 6. State diagrams

### 6a. Outbox event lifecycle

```mermaid
stateDiagram-v2
  [*] --> Blocked : event needs a blob
  [*] --> Pending : local write
  Blocked --> Pending : blob uploaded
  Pending --> Sending : push starts
  Sending --> Confirmed : accepted or duplicate
  Sending --> Pending : network error, backoff
  Sending --> Rejected : validation error 4xx
  Sending --> Held : auth error 401 or 403
  Held --> Pending : new link pasted or PIN entered
  Rejected --> Discarded : member discards
  Rejected --> Pending : member fixes, new event replaces it
  Confirmed --> [*] : moved to log
  Discarded --> [*]
```

| State | Projection shows event | Badge |
|---|---|---|
| Pending, Sending, Blocked | Yes | Offline or syncing |
| Rejected | No | Error with reason |
| Held | Yes | Link not valid, or PIN needed |
| Confirmed | Yes, from log | None |

A conflict is not a rejection. The server accepts it and sets the conflict flag.

| Server answer | Meaning | Client action |
|---|---|---|
| `413 batch_too_large` | The request holds too many events or bytes, more provider rate lookups than `sync.maxRateLookupsPerPush`, or import commits that no commit budget can pay in one push. | Send smaller batches. |
| `413 quota_exceeded` | The group reached its own limit. | Stop the push. Tell the member. |
| `413 instance_full` | The server reached an instance limit: groups, event bytes (`quota.maxInstanceStorageBytes`), or, for an upload only, attachment bytes (`quota.maxInstanceAttachmentBytes`). | Keep events in the outbox. Try again later. |
| `429` | Too many requests. Also when the import commit budgets (`batchCommitEventsPerGroup`, `batchCommitEventsPerIp`) cannot pay for an `import.committed`, or the receipt work budgets (`receiptWorkPerGroup`, `receiptWorkPerIp`) cannot pay for an `expense.items_assigned`. Nothing was applied. | Wait for the time in `Retry-After`. |
| `422 events_rejected`, result `invalid` with `ATTACHMENT_MISSING` | The server does not hold the file of an `attachment.added` (section 5g). | The upload queue puts the photo back to `queued`, uploads it again, and sends the same event again. |
| `422 events_rejected`, result `invalid` with `ATTACHMENT_LIMIT` | The expense or settlement of an `attachment.added` already holds `MAX_ATTACHMENTS_PER_OWNER` (5) photos that are not removed. Photos of the same push count. | Tell the member. Remove a photo first. The uploaded file stays an orphan and the clean up deletes it. |
| `422 events_rejected`, result `invalid` with `RATE_MISMATCH` | A member event claims a `provider` rate that is not the final rate of the server table for its date (04 Algorithms 4.7, M3-14 S3). | For a `*.rate_confirmed`: drop it. The record stays provisional and the next plan sends a new one. For a create or edit: the member picks a manual rate. |
| `422 events_rejected`, result `invalid` with `RATE_UNAVAILABLE` | The server table has no final rate for that date yet: no day that publishes both currencies within 14 days after it, or a currency the table never had. | Same as `RATE_MISMATCH`. Plan again after the next rate refresh. |
| `422 events_rejected`, result `aborted` after another event failed | The push stores nothing, so the server reads no more rate claims for it. | Send the event again without the failed ones. |
| `422 events_rejected`, result `invalid` with `BATCH_OPEN_LIMIT` | The group has `quota.maxOpenBatchesPerGroup` import batches without a commit whose newest event is at most `quota.openBatchMaxAgeDays` old (03 Data model 5b). | Tell the member. Finish or roll back an open import. Any member may roll back. |
| `422 events_rejected`, result `invalid` with `BATCH_SIZE_LIMIT` or `BATCH_INVALID` | An import batch breaks a batch rule: count (10,200 events), bytes (`quota.maxBatchBytes`), sender, content, or closed. | Close the batch with `batch.rolled_back` and plan again. |
| `422 events_rejected`, the same refused `import.committed` again | The server remembers a refused commit of a batch at a group head. The same verdict comes back at once until the head moves. | Do not send a refused commit again. |

Answers of the attachment upload that are not in the check table of section 5g:

| Server answer | Meaning | Client action |
|---|---|---|
| `429 rate_limited` from a full body slot | The process or the IP has the most bodies in flight. No body byte was read. | Keep the photo queued. Wait for `Retry-After`. |
| `408 attachment_timeout` | The body did not arrive within `upload.bodyDeadlineSeconds`. Nothing was stored. | Keep the photo queued. Try again with backoff. |

The limits are in `config/limits.json`. The operator guide is `deploy/README.md`.

### 6b. Attachment lifecycle

```mermaid
stateDiagram-v2
  [*] --> Captured : photo selected
  Captured --> Processed : resize and EXIF removal
  Processed --> Queued : blob stored locally
  Queued --> Uploading : online
  Uploading --> Queued : network error
  Uploading --> Failed : quota or type error
  Uploading --> Uploaded : API stored object
  Uploaded --> Linked : attachment.added confirmed
  Uploaded --> Queued : event refused, file missing on server
  Uploaded --> Orphan : no event after 24 hours
  Orphan --> Purged : worker deletes object
  Linked --> Removed : attachment.removed
  Removed --> Linked : rollback
  Removed --> Purged : group deleted
  Failed --> [*]
  Purged --> [*]
```

A removed attachment keeps its object. A rollback can restore it. A file with no `attachment.added` event after 24 hours is an orphan. The worker function `collectOrphanAttachments` deletes its ledger row and its object.

## 7. API surface

All paths start with `/v1`. Auth is `Authorization: Bearer <group token>` unless stated. Device ID goes in header `X-Device-Id`.

| Method | Path | Purpose | Auth |
|---|---|---|---|
| POST | `/groups` | Create a group. Body has `group.created`. Server stores token hash. | New token, IP rate limit |
| POST | `/groups/{id}/events` | Push up to 200 events. Idempotent by event ID. Returns seq or status for each. An import batch may span several pushes, `import.committed` last (03 Data model 5b). | Group token |
| GET | `/groups/{id}/events?after=<seq>&limit=<n>` | Pull events after cursor. Returns `next`, `has_more`. | Group token |
| GET | `/groups/{id}/stream` | SSE. Sends `head` with the latest seq, never event data. The device resumes from its own cursor. See section 5i. | Group token and grant, sent by fetch stream |
| PUT | `/groups/{id}/attachments/{attId}` | Upload one WebP or JPEG file as the raw body, with `X-Attachment-Sha256`. Idempotent by ID and SHA-256. 201 new, 200 same file, 409 other file. | Group token and grant, upload rate bucket |
| GET | `/groups/{id}/attachments/{attId}` | Download one file. | Group token and grant |
| GET | `/rates?from=&to=` | Cached public rates against the provider base, as decimal strings by date. Reads the table the worker fills; the API never calls the provider. Range up to 120 days, `ETag` and `max-age`. | None. Budget for each IP |
| GET | `/scan/status` | Whether this server scans: `enabled` and the public image limits. | None. Budget for each IP |
| POST | `/groups/{id}/scan` | Receipt image as the raw body (`image/jpeg`, `image/png`, or `image/webp`). Returns 202 `{job_id, status: queued}`. The image stays in memory only. 404 when the scan is off. Section 5h has the refusals. | Group token and grant, IP budget, active jobs of the IP key and the group, GPU seconds of the IP key, group quota |
| GET | `/groups/{id}/scan/{jobId}` | Job status: `queued`, `running`, `done` (with `draft` and `warnings`), or `failed` (with `reason`). A `done` or `failed` job answers once. Then 404. | Group token and grant, pull budget |
| GET | `/export?format=json\|csv` | Not built. CSV, print summary, and JSON are all made on the device. | Group token |
| POST | `/groups/{id}/unlock` | Body: PIN, new grant, device ID. A right PIN stores the grant. | Group token, PIN budget |
| POST | `/groups/{id}/pin` | Set or change the PIN. Body: current PIN (when set), new PIN, new grant, device ID. Revokes all grants. | Group token and grant, PIN budget |
| POST | `/groups/{id}/pin/remove` | Remove the PIN. Body: current PIN. Revokes all grants. | Group token and grant, PIN budget |
| POST | `/groups/{id}/link` | Rotate the link (D26). Body: new token, new grant, device ID. Revokes all grants. | Group token and grant |
| GET | `/groups/{id}` | Group name, base currency, time zone, head seq, PIN set, and `deletion_planned_on` (O3, section 5j). | Group token |
| POST | `/groups/{id}/delete` | Delete the group for everyone (D27). Body: `confirm_name`. 200, 422 on a wrong name. See section 5j. | Group token and grant, delete budget |
| POST | `/groups/{id}/keep` | "Keep group" in the retention warning period (O3). Counts as activity. | Group token and grant, push budget |
| GET | `/healthz` | Liveness. | None |

| Push result status | Meaning | Client action |
|---|---|---|
| `inserted` | New event with seq | Confirm |
| `duplicate` | Same ID and same payload hash | Confirm with original seq |
| `id_reuse` | Same ID, different payload hash | Reject. Client bug. |
| `invalid` | Schema or invariant fails | Reject with reason. For `ATTACHMENT_MISSING`, upload the file again (section 5g). Rate and batch codes: table in section 6a. |
| `quota` | Group quota is full | Hold and show notice |

The browser `EventSource` cannot send headers. The client reads SSE with `fetch` and a stream reader.
SSE carries only a head seq. Data always comes by pull. This keeps one data path.

## 8. Security

| Threat | Control |
|---|---|
| Group link leak (chat forward, screenshot) | PIN option (D03). Immutable log and rollback undo damage (D05). Activity log shows device IDs. A member can rotate the link (D26). |
| Token leak by URL path, query, or Referer | Token only in the fragment. `Referrer-Policy: no-referrer`. Fragment removed after load. API reads token only from header. Logs redact `Authorization`. |
| Token brute force | 128-bit random token. Rate limit on failed auth for each IP. Same 401 for all failures. |
| PIN brute force and hash load | Only a token holder can try a PIN. Wrong PINs use a budget for each group and each IP. Every PIN check also uses a budget that is never given back, and a few hashes run at once (`config/limits.json`, section 4a). The PIN budgets fail closed. A device with a grant never needs them, so a stranger cannot lock it out. Rotation refills the group budgets. PIN hash with scrypt and a salt, off the main thread. Constant-time compares. |
| Upload abuse | Max 2 MiB for each file, counted while the body streams (not from `Content-Length`). Magic byte check for WebP and JPEG, SHA-256 check, allowlist scan that refuses EXIF, XMP, and ICC, size at most 1600 px. Group quota for files and bytes, and an instance cap (D25). Own rate buckets. Body slots for each process and each IP before any body byte is read, and a body deadline, so stalled uploads cannot fill the memory. Credentials checked again after the body is read. Object key built from two UUIDs only. Download: `nosniff`, `Content-Disposition: inline` with a fixed name, CSP `default-src 'none'; sandbox`, `Cache-Control: no-store`. |
| XSS by member names, titles, notes | React escaping only. No `dangerouslySetInnerHTML`. Strict CSP, no inline script. Zod length limits. Control characters removed. |
| CSV formula injection in export | Text cells that start with `=`, `+`, `-`, `@`, tab, or carriage return get a leading apostrophe. Amount cells that the app formats itself are plain decimals and are left as they are. |
| GPU exhaustion by scan abuse | Scan quota for each group each day and a budget for each IP (`scan` in `config/limits.json`). At most 1 job that waits or runs for each IP key and 2 for each group, a fair queue across IP keys, and 600 GPU seconds an hour for each IP key. IPv6 is keyed by `/56` for the scan. Body slots and a body deadline before any image is read. Image size and pixel limits. `SCAN_CONCURRENCY` jobs at once, a bounded queue (`SCAN_QUEUE_LENGTH`), a cap on held jobs, and a job timeout. A full queue gives 503 `scan_busy`, a spent quota gives 429. Never run on a real GPU. |
| Prompt injection by a receipt | Rules in the system message, the image alone in the user message, a strict output schema, integer money, cleaned text, and a draft that the user reviews. The answer is never run or fetched. No redirect, response size cap, and a runtime URL that only the operator sets (no SSRF). Section 5h. |
| Image kept after the scan | Image and draft live in process memory only. The image is dropped when the inference ends. The job is dropped at its first read or after `jobTtlSeconds`. Nothing in the database, in object storage, or in a log. |
| Scan runtime exposed to the internet | `compose.scan.yaml` publishes no port. The runtime joins the `scan` network only. Only `api` and `scan-runtime` join it. Caddy has no route to it. The URL is set by the operator only. Never run. |
| Malicious member edits history | Events are immutable. Rollback restores any version. |
| Quota exhaustion and DoS | Rate limits for events, uploads, rates, and scans for each group and IP. Body size limits. Page limit 500. Stream caps for each group, IP, and process, and an open budget for each IP (section 5i). Import commits use work budgets of their own and a byte cap for each batch, and a refused commit is remembered (03 Data model 5b). Rate claims read at most `sync.maxRateLookupsPerPush` bounded windows for each push. |
| Open stream after a new link or PIN | Each stream checks its token and grant on every notice and every `recheckSeconds`. Rotation and PIN changes send a notice, so the stream closes at once. |
| Data leak through the stream | The stream sends the head seq only. Data comes by pull, behind the same auth. |
| Payment deep link tampering | Links built from fixed templates for each provider. Handles validated by pattern. |
| Group delete by a stranger or by mistake | Only a token holder, with the grant when a PIN is set, checked under the row lock. Typed group name. Own rate budget. Export offered first. |
| Deleted data that stays readable | Every route checks the delete mark from step 1 and answers 410. Rows and objects go in a fixed order that the worker finishes after a crash (section 5j). |
| Lost or stolen device | "Leave group on this device" clears the token, grant, and data of that group in IndexedDB. Another member can rotate the link. |
| Server data exposure | Only token hashes stored. TLS everywhere. Data is not end-to-end encrypted (O4). |
| Third-party tracking | No third-party scripts. CSP `default-src 'self'` (D24). |

## 9. Deployment (Docker Compose self-host)

The stack is in `deploy/compose.yaml`, with `deploy/Dockerfile`. Both were written on a machine with no Docker daemon. The images were never built and the stack was never started. See [deploy/README.md](../deploy/README.md).

```mermaid
flowchart LR
  user(["Member devices"])
  subgraph host["Docker host"]
    pre["preflight<br/>placeholder password check, exits"]
    web["web<br/>Caddy: TLS, static PWA, reverse proxy"]
    api["api<br/>Hono on Node.js"]
    mig["migrate<br/>one-shot"]
    minit["minio-init<br/>one-shot, bucket user"]
    worker["worker"]
    pg[("postgres")]
    minio[("minio")]
    v1[("volume pgdata")]
    v2[("volume miniodata")]
    v3[("volumes caddydata, caddyconfig")]
  end
  ext1["Rate provider<br/>Frankfurter"]
  subgraph gpuhost["Optional, never run: GPU overlay (compose.scan.yaml)"]
    scanrt["scan-runtime<br/>Ollama, local vision model"]
    v4[("volume scanmodels")]
  end
  pre --> pg
  pre --> minio
  pg --> mig
  mig --> api
  mig --> worker
  minio --> minit
  minit --> api
  minit --> worker
  user -->|"443"| web
  web -->|"/v1"| api
  api --> pg
  api --> minio
  worker --> pg
  worker --> minio
  pg --- v1
  minio --- v2
  web --- v3
  worker --> ext1
  api -.->|"scan only"| scanrt
  scanrt --- v4
```

| Service | Image target | Role |
|---|---|---|
| `preflight` | `postgres` image | Stops the stack when an env file holds a placeholder password. Exits at once. |
| `postgres` | `postgres` image | Database. Volume `pgdata`. |
| `minio` | `minio` image | Object storage. Volume `miniodata`. |
| `migrate` | `api` | One-shot. Applies migrations before `api` and `worker` start. Reads `DATABASE_URL` only. |
| `minio-init` | `minio` image | One-shot. Makes the bucket, a policy for that bucket only, and the user that `api` and `worker` use (M3-14 S13). Never run. |
| `api` | `api` | HTTP API. No published port. |
| `worker` | `worker` | Recurring bills, rates, attachment clean up, retention. No port. |
| `web` | `web` | Caddy with the built PWA. The only service with published ports (80, 443, 443/udp). |

| File | Content |
|---|---|
| `deploy/compose.yaml` | Services, two networks (`edge`, `backend`), four volumes (`pgdata`, `miniodata`, `caddydata`, `caddyconfig`). No secrets. |
| `deploy/Dockerfile` | Targets `api`, `worker`, `web`. Base images pinned by digest. |
| `config/Caddyfile` | Site, TLS, static files, `/v1` proxy, SSE flush. |
| `config/security-headers.caddy` | CSP, Referrer-Policy, HSTS, nosniff. Imported by Caddyfile. |
| `config/api.env.example` | Port, database URL, object storage settings, log level. Copy to `config/api.env`. |
| `config/worker.env.example` | Tick interval, batch size, health file, rate fetch (on or off, provider URL, backfill days, publish time), attachment clean up, group retention (on or off), object storage. The catch-up limit is fixed in `packages/schema`. |
| `config/web.env.example` | `SITE_ADDRESS` (the domain Caddy serves) and `API_UPSTREAM` (where `/v1` goes). |
| `config/postgres.env.example` | Database name, user, password. |
| `config/minio.env.example` | Root user and password (only `minio` and `minio-init` read them), bucket name, and the bucket user and password for `api` and `worker`. |
| `config/limits.json` | Rate limits, storage quota, body sizes, stream and upload limits, group retention periods, and the `scan` section (quota, IP budget, image limits, job time limit). |
| `config/scan.env.example` | Optional. Scan runtime URL, model, timeout, concurrency, queue length. Copy to `config/scan.env`. Without it the scan is off. |
| `deploy/compose.scan.yaml` | Optional overlay. The `scan-runtime` service (Ollama) on its own `scan` network (only `api` and `scan-runtime` join; `internal` after the model pull), `mem_limit` and `pids_limit`, a version tag whose digest the operator pins, a GPU reservation, volume `scanmodels`, no published port. Never started. |

The real files `config/*.env` are not committed. Copy each example and edit it.

| Planned, not built | Design |
|---|---|
| `config/rates.yaml` | With a second provider (O5): provider order and base URLs. Until then the rate settings are in `config/worker.env`. |

Only `web` publishes ports. Other services use the internal networks. The optional `scan-runtime` service can run on the same host or on another GPU host that the internal network reaches. Set `SCAN_RUNTIME_URL` to its address.

## 10. Feature to component traceability

Key: X = main work, o = supporting work. F14 is built (M5). It has the on-device reader, the scan screens, item assignment, the API, and the scan overlay. The overlay never ran on a GPU.

| Feature | core | schema | web UI | local store and outbox | service worker | api | worker | PostgreSQL | object storage | rate provider | scan runtime |
|---|---|---|---|---|---|---|---|---|---|---|---|
| F01 Group link | | X | X | X | | X | | X | | | |
| F02 Simplification | X | | X | o | | | | | | | |
| F03 Flexible splits | X | X | X | o | | o | | o | | | |
| F04 Multi-currency | X | X | X | X | | X | X | X | | X | |
| F05 Recurring bills | X | X | X | o | | o | X | X | | | |
| F06 Dynamic roster | X | X | X | o | | o | o | X | | | |
| F07 Presets | X | X | X | o | | o | o | X | | | |
| F08 Log and rollback | X | X | X | X | | X | | X | | | |
| F09 Attachments | | X | X | X | | X | o | X | X | | |
| F10 Offline and PWA | X | o | X | X | X | X | | o | | | |
| F11 Payment deep links | o | X | X | o | | | | | | | |
| F12 Partial settlements | X | X | X | o | | o | | X | | | |
| F13 Export and import | o | X | X | X | | X | | X | | | |
| F14 Receipt scan | X | X | X | | | X | | | | | X |
| F15 Summaries | X | o | X | o | | | | o | | | |
| F16 Privacy | | | X | o | X | X | | o | | | o |
