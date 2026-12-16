# 02 Architecture

This document shows the system structure. [00 Decisions](00-decisions.md) is the source of truth.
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
  rates["Rate provider<br/>Frankfurter and second provider"]
  pay["Payment apps"]
  subgraph operator["Operator hardware"]
    scanrt["Scan runtime (optional)<br/>Ollama, local vision model, GPU"]
  end

  d1 --> pwa
  d2 --> pwa
  pwa -->|"HTTPS, group token in header"| api
  api -->|"SSE"| pwa
  api --> db
  api --> obj
  api -->|"internal network, optional"| scanrt
  worker --> db
  worker -->|"daily fetch"| rates
  api -->|"cache miss"| rates
  pwa -.->|"deep link only, no server call"| pay
```

| Element | Role | Decision |
|---|---|---|
| Member device | Runs the PWA. Keeps a full local copy of each group. | D02, F10 |
| API | Auth by group token. Accepts and serves events. Stores files. | D01, D06 |
| Worker | Posts recurring bills. Fetches rates. | D18, D12 |
| PostgreSQL | Event log and server projection. | D04 |
| Object storage | Attachment files. | D19 |
| Rate provider | Daily exchange rates. No key. | D12 |
| Scan runtime | Optional. Runs a local vision model on the operator GPU. Reads receipt images. No key. No external call. | D20 |
| Payment apps | Opened by deep link on the device. The server never contacts them. | D22 |

## 2. Monorepo containers and dependencies

```mermaid
flowchart TB
  core["packages/core<br/>splits, balances, simplification,<br/>rates, roster, projection reducer"]
  schema["packages/schema<br/>Zod: event envelope, payloads, API"]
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
```

| Rule | Value |
|---|---|
| `packages/core` | Pure functions. No I/O, no clock, no random. Inputs give outputs. |
| Projection reducer | Lives in `packages/core`. Client and server use the same reducer (D17). |
| `packages/schema` | Types only plus Zod. `core` imports its types. |
| Apps | Apps never import other apps. One exception: the worker imports the store entry of the API (`@balance/api/store`, database and append path only, no HTTP code). |
| Worker and API | They share the database and one append path. They do not call each other. |

## 3. Client internal structure

```mermaid
flowchart TB
  ui["UI<br/>React screens"]
  cmd["Command layer<br/>validate with core and schema"]
  proj["Projection engine<br/>core reducer"]
  subgraph dexie["Local store (Dexie, IndexedDB)"]
    log[("events<br/>confirmed log")]
    outbox[("outbox<br/>pending events")]
    views[("projection stores")]
    blobs[("blobs<br/>attachment files")]
    meta[("groups, meta, rates")]
  end
  sync["Sync engine<br/>push, pull, SSE"]
  sw["Service worker<br/>Workbox precache, file cache"]
  net(["API"])

  ui -->|"user action"| cmd
  cmd -->|"new event"| outbox
  outbox --> proj
  log --> proj
  proj --> views
  views -->|"liveQuery"| ui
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
| UI | Renders projection stores. Never writes projection stores directly. |
| Command layer | Builds an event with envelope. Checks invariants with `core`. Writes outbox and projection in one Dexie transaction. |
| Projection engine | Folds the confirmed log by `seq`. Then folds pending outbox events in local order. |
| Sync engine | Pushes the outbox in order. Pulls after the cursor. Listens to SSE. Uploads blobs. |
| Service worker | Precaches the app shell. Caches attachment files. It never sees the group token. |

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

The recurring worker writes through the same append path with an explicit server caller. It has no client credential to check.

A device makes a new token or grant before the call. It saves it in `next_token` or `next_grant`, with `next_call_until`. A lost answer cannot lose the key. On the next 401 or 403 the device tries the saved pair. It keeps the pair when the server accepts it. A refusal drops the pair only in two cases:

| Case | Why it is safe |
|---|---|
| The check was sent after the server answered the call | The change has committed or never will. |
| The check was sent after `next_call_until` (60 s) | The call cannot still run. |

A check sent earlier may reach the server before the change commits. A rotation retry with the new token as Bearer is a no-op success.

"Leave group on this device" deletes the group row, log, outbox, projections, and conflicts. It also deletes attachments and files by `group_id` (client schema version 3) and the sync lock row.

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
  App->>App: Build projection with core reducer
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
  App->>DB: One transaction writes outbox and projection
  App-->>U: Show expense as pending
  App->>API: POST /v1/groups/{id}/events with expense.created
  API->>API: Zod check, core recomputes shares
  API->>PG: Insert event, update projection, assign seq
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
  App->>App: Rebuild projection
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
  A->>A: Show conflict notice with both versions
  B->>B: Show conflict notice with both versions
  opt Member prefers version 2
    A->>API: entity.rolled_back to event seq 40
  end
```

"Last writer" means the higher server `seq`. Client clocks are not used for ordering.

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
  App->>API: PUT /v1/attachments/id with WebP body and hash
  API->>API: Check quota, size, magic bytes, hash
  API->>S3: Put object under group id and attachment id
  API-->>App: 201 Created, or 200 if same id and hash exist
  App->>DB: Blob state uploaded
  App->>DB: Release attachment.added
  App->>API: POST /v1/groups/{id}/events
  API-->>App: Accepted with seq
```

### 5h. Receipt scan (D20)

The scan is a job. The client polls the job status. The API holds no request open during inference.

```mermaid
sequenceDiagram
  actor U as Member
  participant App as Web app
  participant API as API
  participant Q as Scan queue
  participant SR as Scan runtime (local GPU)
  U->>App: Tap Scan receipt
  App->>App: Resize image, drop EXIF
  App->>API: POST /v1/scan with image
  API->>API: Check scan on, quota, rate limit, queue length
  API->>Q: Add job with image in memory
  API-->>App: 202 with job id, status queued
  loop Every 2 seconds until done
    App->>API: GET /v1/scan/job id
    API-->>App: queued, running, done, or failed
  end
  App-->>U: Progress screen
  Q->>SR: Image plus fixed instructions and JSON output schema
  SR-->>Q: Items, tax, tip, total
  Q->>Q: Zod check, numbers to minor units, sum check
  API-->>App: Status done with draft and warnings
  API->>API: Delete image and job data after first read or 10 minutes
  App-->>U: Review screen, then assign items
  U->>App: Fix items, assign items to members, save
  App->>App: core splits items, tax and tip in proportion (D21)
  App->>API: POST /v1/groups/{id}/events with expense.created, split method item
```

A job that runs past the timeout in `config/scan.env` ends as `failed`. The member then types items by hand.
If scan is off, the API returns `404` for `/scan`. The app hides the scan button.

The scan draft is not an event. Only the saved expense goes into the log.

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
| `413 batch_too_large` | The request holds too many events or bytes. | Send smaller batches. |
| `413 quota_exceeded` | The group reached its own limit. | Stop the push. Tell the member. |
| `413 instance_full` | The server reached its total limit. | Keep events in the outbox. Try again later. |
| `429` | Too many requests. | Wait for the time in `Retry-After`. |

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
  Uploaded --> Orphan : no event after 24 hours
  Orphan --> Purged : worker deletes object
  Linked --> Removed : attachment.removed
  Removed --> Linked : rollback
  Removed --> Purged : group deleted
  Failed --> [*]
  Purged --> [*]
```

A removed attachment keeps its object. A rollback can restore it.

## 7. API surface

All paths start with `/v1`. Auth is `Authorization: Bearer <group token>` unless stated. Device ID goes in header `X-Device-Id`.

| Method | Path | Purpose | Auth |
|---|---|---|---|
| POST | `/groups` | Create a group. Body has `group.created`. Server stores token hash. | New token, IP rate limit |
| POST | `/groups/{id}/events` | Push up to 200 events. Idempotent by event ID. Returns seq or status for each. | Group token |
| GET | `/groups/{id}/events?after=<seq>&limit=<n>` | Pull events after cursor. Returns `next`, `has_more`. | Group token |
| GET | `/stream` | SSE. Sends `head` with the latest seq. Supports `Last-Event-ID`. | Group token, sent by fetch stream |
| PUT | `/attachments/{id}` | Upload one WebP file. Idempotent by ID and SHA-256. | Group token |
| GET | `/attachments/{id}` | Download one file. | Group token |
| GET | `/rates?date=&from=&to=` | Rate for a date. Cache first, then provider. | Group token |
| POST | `/scan` | Receipt image to scan job. Returns 202 and a job ID. Image not stored. | Group token, scan quota |
| GET | `/scan/{job}` | Job status. Returns the draft when done. Draft is deleted after the first read. | Group token |
| GET | `/export?format=json\|csv` | Full log as JSON or projection as CSV. PDF is built on the client. | Group token |
| POST | `/groups/{id}/unlock` | Body: PIN, new grant, device ID. A right PIN stores the grant. | Group token, PIN budget |
| POST | `/groups/{id}/pin` | Set or change the PIN. Body: current PIN (when set), new PIN, new grant, device ID. Revokes all grants. | Group token and grant, PIN budget |
| POST | `/groups/{id}/pin/remove` | Remove the PIN. Body: current PIN. Revokes all grants. | Group token and grant, PIN budget |
| POST | `/groups/{id}/link` | Rotate the link (D26). Body: new token, new grant, device ID. Revokes all grants. | Group token and grant |
| GET | `/healthz` | Liveness. | None |

| Push result status | Meaning | Client action |
|---|---|---|
| `inserted` | New event with seq | Confirm |
| `duplicate` | Same ID and same payload hash | Confirm with original seq |
| `id_reuse` | Same ID, different payload hash | Reject. Client bug. |
| `invalid` | Schema or invariant fails | Reject with reason |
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
| Upload abuse | Max 2 MB for each file. Magic byte check for WebP and JPEG. Group storage quota (D25). `X-Content-Type-Options: nosniff`. Files served with `Content-Disposition: attachment` unless image. |
| XSS by member names, titles, notes | React escaping only. No `dangerouslySetInnerHTML`. Strict CSP, no inline script. Zod length limits. Control characters removed. |
| CSV formula injection in export | Cells that start with `=`, `+`, `-`, `@` get a leading quote. |
| Prompt injection from receipt text | Model has no tools. Output must match a strict schema. Numbers checked. Text shown as plain text. Member reviews before save. |
| GPU exhaustion by scan abuse | Scan quota for each group. One job at a time on the GPU. Queue length limit in `config/scan.env`. Job timeout. Full queue gives a clear refusal. Rate limit for each group and IP. |
| Scan runtime exposed to the internet | Runtime listens on the internal network only. Caddy has no route to it. No API key, so no outside access. |
| Malicious member edits history | Events are immutable. Rollback restores any version. |
| Quota exhaustion and DoS | Rate limits for events, scans, and uploads for each group and IP. Body size limits. Page limit 500. SSE connection limit for each group. |
| Payment deep link tampering | Links built from fixed templates for each provider. Handles validated by pattern. |
| Lost or stolen device | "Leave group on this device" clears the token, grant, and data of that group in IndexedDB. Another member can rotate the link. |
| Server data exposure | Only token hashes stored. TLS everywhere. Data is not end-to-end encrypted (O4). |
| Third-party tracking | No third-party scripts. CSP `default-src 'self'` (D24). |

## 9. Deployment (Docker Compose self-host)

```mermaid
flowchart LR
  user(["Member devices"])
  subgraph host["Docker host"]
    caddy["caddy<br/>TLS, static PWA, reverse proxy"]
    api["api<br/>Hono on Node.js"]
    worker["worker"]
    pg[("postgres")]
    minio[("minio")]
    v1[("volume pgdata")]
    v2[("volume miniodata")]
    v3[("volume caddydata")]
  end
  ext1["Rate providers"]
  subgraph gpuhost["Operator GPU host (optional compose.scan.yaml)"]
    scanrt["scan-runtime<br/>Ollama, local vision model"]
    v4[("volume modeldata")]
  end
  user -->|"443"| caddy
  caddy -->|"/v1"| api
  api --> pg
  api --> minio
  worker --> pg
  worker --> minio
  pg --- v1
  minio --- v2
  caddy --- v3
  worker --> ext1
  api --> ext1
  api -->|"internal network"| scanrt
  scanrt --- v4
```

| Config file | Content |
|---|---|
| `compose.yaml` | Services, networks, volumes. No secrets. |
| `config/Caddyfile` | Site, TLS, static files, `/v1` proxy, SSE flush. |
| `config/security-headers.caddy` | CSP, Referrer-Policy, HSTS, nosniff. Imported by Caddyfile. |
| `config/api.env` | Port, database URL, object storage endpoint, log level. |
| `config/worker.env` | Tick interval, batch size, health file. The catch-up limit is fixed in `packages/schema`. |
| `config/postgres.env` | Database name, user, password. |
| `config/minio.env` | Root user, password, bucket name. |
| `config/limits.json` | Rate limits, storage quota, scan quota, body sizes. |
| `config/rates.yaml` | Provider order, base URLs, fetch time. |
| `config/scan.env` | Scan on or off, runtime URL (OpenAI-compatible API), model name, timeout, queue length. No API key. |
| `compose.scan.yaml` | Optional. The `scan-runtime` service (Ollama) with GPU access. Not needed when scan is off. |
| `.env.example` | Template for secrets. The real `.env` files are not committed. |

Only `caddy` exposes a port. Other services, including `scan-runtime`, use the internal network.
The `scan-runtime` service can run on the same host or on another GPU host that the internal network reaches.

## 10. Feature to component traceability

Key: X = main work, o = supporting work.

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
| F09 Attachments | | X | X | X | X | X | o | X | X | | |
| F10 Offline and PWA | X | o | X | X | X | X | | o | | | |
| F11 Payment deep links | o | X | X | o | | | | | | | |
| F12 Partial settlements | X | X | X | o | | o | | X | | | |
| F13 Export and import | o | X | X | X | | X | | X | | | |
| F14 Receipt scan | X | X | X | | | X | | | | | X |
| F15 Summaries | X | o | X | o | | | | o | | | |
| F16 Privacy | | | X | o | X | X | | o | | | o |
