# 09 Application architecture

This document shows the application as built. It was written from the code, not from the other documents.
[02 Architecture](02-architecture.md) is the design. Where 02 is right, this file links to it. Section 13 lists the differences that were settled on 2026-12-05.
Related: [03 Data model](03-data-model.md), [08 Handoff](08-handoff.md), [deploy/README.md](../deploy/README.md).

Status of the code on 2026-12-05: M0 to M5 are done. M5 is closed with its security fix round (`docs/reviews/m5-13-security-review.md`). No unit is in flight.

| Never run | Where | Note |
|---|---|---|
| Docker images and the compose stack | `deploy/Dockerfile`, `deploy/compose.yaml` | No Docker daemon was available. [deploy/README.md](../deploy/README.md) has the first deploy checklist. |
| Caddy config | `config/Caddyfile`, `config/security-headers.caddy` | Only the e2e static server used the headers. |
| Scan overlay and a real model | `deploy/compose.scan.yaml`, `config/scan.env.example` | The work machine has no GPU. A fake runtime backs all scan tests. |
| Settle Up file format | `packages/core/src/import/settleup` | Tested on fixtures only. Not checked against a real export. |
| On-device reader on real photos | `apps/web/src/features/scan/ocr` | Tested on one drawn receipt (spec 29). |

Built, not yet verified as final: the import batch over several pushes (`apps/api/src/db/event-store.ts`, `packages/core/src/projection`). Also built: the server check of provider rates (`apps/api/src/sync/rate-check.ts`, `packages/core/src/projection/rate-claims.ts`).

## 1. Overview

```mermaid
flowchart LR
  subgraph browser["Browser"]
    pwa["PWA<br/>React, Dexie"]
    sw["Service worker<br/>precache, reader cache"]
    idb[("IndexedDB")]
  end
  proxy["Reverse proxy<br/>Caddy, config only"]
  api["API process<br/>Hono on Node"]
  worker["Worker process<br/>tick loop"]
  pg[("PostgreSQL")]
  obj[("Object storage<br/>S3, MinIO, folder")]
  rates["Rate provider<br/>Frankfurter"]
  scanrt["Scan runtime<br/>Ollama, optional"]
  pwa --- idb
  pwa --- sw
  pwa -->|"HTTPS, JSON, SSE"| proxy
  proxy -->|"HTTP /v1"| api
  api -->|"SQL, LISTEN"| pg
  api -->|"S3 API, SigV4"| obj
  worker -->|"SQL"| pg
  worker -->|"S3 API"| obj
  worker -->|"HTTPS GET, once a day"| rates
  api -.->|"HTTP, scan network only"| scanrt
```

| Part | Runs as | Talks to | Protocol |
|---|---|---|---|
| PWA | Browser tab | API through the proxy | HTTPS JSON, SSE read by `fetch` |
| Service worker | Browser worker | Cache storage | Workbox precache of the app shell. A `CacheFirst` route for the on-device reader files. |
| API | `apps/api/src/main.ts` | PostgreSQL, object storage | SQL (node-postgres), S3 API |
| Worker | `apps/worker/src/main.ts` | PostgreSQL, object storage, rate provider | SQL, S3 API, HTTPS |
| PostgreSQL | Container | API, worker | SQL. The API also uses `LISTEN` and `NOTIFY`. |
| Object storage | Container or folder | API, worker | S3 API, or the local file system |
| Reverse proxy | Caddy, compose service `web` | Static files, API | Config in `config/Caddyfile`. Never run. |
| Rate provider | External | Worker only | HTTPS. The API never calls it. |
| Scan runtime | Ollama container on the operator GPU (optional overlay) | API only | HTTP, OpenAI-compatible, on the `scan` network. Never run. |

The API and the worker never call each other. They share the database and one append path.

## 2. Workspace map

| Package | Purpose | Entry points (`exports`) | May depend on |
|---|---|---|---|
| `packages/schema` | Zod schemas, limits, ids, lists | `.` (`src/index.ts`) | `zod`, `uuidv7` |
| `packages/core` | Pure money and event logic | `.` (`src/index.ts`) | `schema` |
| `apps/api` | HTTP API and event store | `.` (test harness), `./store` | `core`, `schema` |
| `apps/worker` | Tick loop and jobs | `.` (`src/index.ts`) | `api/store`, `core`, `schema` |
| `apps/web` | PWA (no `exports`, built by Vite) | none | `core`, `schema` |
| `tools/docs` | Docs linter (`lint:docs`): Mermaid, em dashes, long sentences, release wording | none | none |
| `tools/ci` | Request audit of the built web app, privacy guards (dependency deny-list, third-party origin scan), layering and purity checks | none | none |
| `tests/e2e` | Playwright harness and specs | none | `api`, `core`, `schema`, PGlite (dev) |
| `tests/fixtures` | Splitwise sample files | none | none |

Other folders are not packages: `config` (env examples, `limits.json`, Caddy files), `deploy` (compose and the operator guide), `docs`.

```mermaid
flowchart TB
  schema["packages/schema"]
  core["packages/core"]
  api["apps/api"]
  worker["apps/worker"]
  web["apps/web"]
  e2e["tests/e2e"]
  core --> schema
  api --> core
  api --> schema
  web --> core
  web --> schema
  worker --> api
  worker --> core
  worker --> schema
  e2e -.->|"dev"| api
```

The graph comes from the `dependencies` of each `package.json`. Imports in `src` confirm it.

| Layering rule | Detail |
|---|---|
| `schema` imports no workspace package | True. It imports `zod` and `uuidv7` only. |
| `core` imports `schema` only | True. Every workspace import in `core/src` is `@balance/schema`. |
| `core` has no I/O, no clock, no random | True in `src`. No `node:` import. No `Date.now` or `Math.random`. |
| Apps do not import apps | One exception: `worker` imports `@balance/api/store`. That entry has no HTTP code. |
| Tests may import more | Worker tests import `@balance/api`. The e2e harness imports two worker source files by path (`apps/worker/src/index.ts`, `apps/worker/src/rates/index.ts`). |

| Enforcement | State |
|---|---|
| `package.json` dependencies | pnpm resolves only declared packages. An undeclared import fails to resolve. |
| `eslint.config.js` | Recommended rules, plus Prettier, plus layering rules for each `src` folder: `no-restricted-imports` (workspace packages), `no-restricted-globals` and `no-restricted-syntax` (no I/O, clock, or random in `core`), and a local rule that bans a relative import across package roots. Two paths are allowed by name: the e2e harness reads two worker source files. |
| `tsconfig` | Each package extends `tsconfig.base.json`. There are no project references. |
| `tools/ci` | Checks requests of the built web app. `test/layering.test.ts` reads each `package.json` and asserts the allowed workspace dependency graph (`@balance/e2e` may use `api`, `core`, `schema`). |
| Tests | The purity of `core` is enforced by the ESLint rules above, not by a test. Test folders are not covered by those rules. |

## 3. packages/schema

| Module | Content |
|---|---|
| `limits.ts` | Hard limits for strings and lists, push size, pull size, PIN length, import limits, receipt and scan shape limits (`MAX_RECEIPT_ASSIGNEE_ENTRIES`, `SCAN_*`) |
| `primitives.ts` | Currency code, minor amount, date, timestamp, time zone, rate, split inputs |
| `text.ts` | Label and note normalization, forbidden characters |
| `ids.ts` | UUIDv7 brands, `newId`, device id, `SYSTEM_DEVICE_ID` |
| `events/*` | Event bodies by area: group, member, expense, settlement, preset, recurring, category, attachment, log |
| `envelope.ts` | Client and stored envelope, `EventBody` union, `EVENT_TYPES`, envelope checks |
| `sync.ts` | Push request, push status and codes, pull query and response |
| `groups.ts` | Create group, token and PIN formats, unlock, set PIN, rotate link |
| `group-delete.ts` | Delete and keep requests, typed name check, status codes |
| `rates.ts` | `/rates` query and response, range and age limits |
| `attachment-upload.ts` | Upload header, error codes, size side limit |
| `scan.ts` | `ScanDraft`, job and status responses, failure reasons, the JSON schema that the model must follow |
| `categories.ts`, `currencies.ts` | Fixed category list, currency list |
| `export.ts` | Export file format `balance-export`, version 1 |
| `zod-config.ts` | Turns off the Zod code generation path, so a strict CSP sees no `new Function` (D24). Loaded first by `index.ts`. |

## 4. packages/core

| Module | Purpose | Main functions |
|---|---|---|
| `money` | Integer minor units, currencies | `money`, `add`, `subtract`, `allocate`, `formatMoney`, `parseMoney`, `divRound` |
| `split` | Shares for five methods | `computeShares`, `equalShares`, `exactShares`, `percentShares`, `weightShares`, `itemShares`, `itemSplitPreview`, `itemAssignmentIssue`, `splitAmongPayers`. An item split with more than `MAX_RECEIPT_ASSIGNEE_ENTRIES` (2,000) assignee entries throws `RECEIPT_TOO_LARGE` before any allocation. |
| `receipt` | Receipt scan draft to item split expense, tap-to-assign rows and their fold rule, assign screen totals, activity helpers (M5-04, M5-05) | `receiptDraftFromScan`, `checkReceiptTotal`, `resolveReceiptTotal`, `buildReceiptExpense`, `receiptAssignView`, `toggleItemMember`, `splitUnassignedAmong`, `itemsAssignedBodies`, `applyItemAssignments`, `diffItemAssignments`, `assignmentSessions` |
| `projection` | Fold of events into state, rollback plan, rate claim and confirm helpers | `project`, `applyEvent`, `applyEvents`, `ProjectionBuilder`, `applyPending`, `planRollback`, `stampEvent` |
| `balance` | Net balance per member | `computeBalances`, `applyTransfers`, `checkOverpayment` |
| `simplify` | Fewest transfers | `simplifyDebts`, `greedyTransfers`, `exactTransfers` |
| `roster` | Member active periods | `leavePeriods`, `rejoinPeriods`, `activeMemberIds`, `defaultParticipants`, `periodChangeImpact` |
| `recurrence` | Recurring schedule and catch up | `nextOccurrence`, `dueOccurrences`, `buildOccurrenceExpense`, `occurrenceEventId` |
| `preset` | Split presets | `validatePreset`, `applyPreset` |
| `summary` | Spend by member, category, month | `summarize` |
| `fx` | Rates and conversion | `lockRate`, `chooseRate`, `convertMinor`, `convertExpenseLines`, `crossRate` |
| `payment` | Payment links and handles | `buildPayment`, `paymentOptions`, `epcPayload`, `normalizeHandle` |
| `import` | Splitwise and Settle Up parse and plan | `parseSplitwiseCsv`, `planSplitwiseImport`, `parseCsv`, `rebuildExpense`, `parseSettleUpCsv`, `planSettleUpImport`, `detectImportSource` |

```mermaid
flowchart LR
  ev["Client event<br/>from schema"] --> st["stampEvent<br/>seq, version, conflict"]
  st --> ap["applyResolved<br/>per type handler"]
  ap --> inv["Invariant checks<br/>I01 and up"]
  inv -->|"ok"| state[("ProjectionState")]
  inv -->|"fails"| err["ProjectionError<br/>with code"]
  state --> bal["computeBalances"]
  bal --> simp["simplifyDebts"]
  simp --> tr["Suggested transfers"]
  state --> sum["summarize"]
  pend["Outbox events"] --> pa["applyPending"]
  state --> pa
  pa --> view["View with local changes"]
```

| Fact | Detail |
|---|---|
| One fold for both sides | The API and the web app use the same `project` and `ProjectionBuilder`. |
| Copy on write | `Draft` copies a map only on the first write. A push costs one copy per touched map. |
| Gap check | A seq gap throws `SEQ_GAP`. A seq at or below `lastSeq` is a no-op. |
| Reference fold | `packages/core/test/projection/reference` is a second, simple fold. `fold-equivalence.test.ts` compares it with the real fold on random programs. |

## 5. apps/api

| Layer | Folder | Role |
|---|---|---|
| Entry | `main.ts`, `app.ts` | Load config, migrate, build storage and hub, serve |
| Routes | `routes` | `groups`, `events`, `stream`, `group-security`, `group-delete`, `rates`, `attachments`, `scan` |
| Auth | `auth` | Token hash, PIN scrypt, `groupAuth` middleware |
| Security | `security` | CORS, rate limits, quotas, instance caps, upload slots, work gate |
| Sync | `sync` | State loader with cache, stream hub, head listener, rate check, wire format |
| Database | `db` | Drizzle schema, client, event store, group security, delete, retention, recurring |
| Attachments | `attachments` | Image checks, ledger store, presence check |
| Scan | `scan` | Runtime adapter, job table and fair queue, GPU seconds budget, image checks, prompt, draft builder |
| Storage | `storage` | Port with S3 (SigV4), filesystem, and memory drivers |
| HTTP | `http` | JSON error body, safe JSON body parse |
| Config | `config.ts`, `constants.ts` | Env and `limits.json` parsing, fixed constants |

The route table is in [02 section 7](02-architecture.md#7-api-surface).

### 5.1 One request

```mermaid
flowchart TB
  r["Request"] --> c["CORS<br/>same origin by default"]
  c --> h["Header hook<br/>nosniff, no-referrer, no-store after next unless the route set a cache rule"]
  h --> b["Body limit<br/>skipped for attachment PUT"]
  b --> a["groupAuth<br/>token hash, delete mark, PIN grant"]
  a --> l["Route rate limit<br/>push, pull, upload, delete"]
  l --> v["Route handler<br/>Zod parse"]
  v --> s["Store call"]
  s --> e["onError<br/>JSON error body, no detail"]
```

| Step | Where | Note |
|---|---|---|
| Failed auth budget | `groupAuth` | Charged only when the token fails. A valid token is never refused by it. |
| Deleted group | `groupAuth` | Answers 410 before the PIN check. |
| PIN | `groupAuth` | Valid token and no grant gives 403 `pin_required`. `unlock` skips the grant. |
| Health and rates | `routes` | `/healthz` has no auth. `/rates` has a per IP budget only. |
| Scan status | `routes/scan.ts` | `GET /scan/status` has no auth and a per IP budget. The job routes answer 404 when the scan is off. |

### 5.2 Append transaction

```mermaid
sequenceDiagram
  participant R as Route
  participant E as appendInTransaction
  participant DB as PostgreSQL
  participant F as ProjectionBuilder
  R->>E: events, credentials
  E->>DB: SELECT group FOR UPDATE
  E->>E: group deleted? credentials still valid?
  E->>DB: read known ids, run dates, files
  E->>F: load state at head seq
  loop each new event
    E->>E: hash, duplicate, storable, envelope, file, photo limit of the owner, batch limit
    E->>DB: rate claim check (client callers only, per claim)
    E->>E: run date
    E->>E: receipt work budget (items_assigned only)
    E->>F: stampEvent then apply
  end
  E->>DB: quota and instance caps
  E->>DB: INSERT events with gapless seq
  E->>DB: recurring tables, then head, bytes, activity
  E->>DB: NOTIFY new head (only when events were stored)
  E-->>R: results per event
```

| Rule | Detail |
|---|---|
| Atomic | One bad event rolls back the push. The rest get status `aborted`. |
| Idempotent | Same id and same hash gives `duplicate`. Same id and other hash gives `id_reuse`. |
| Caller kinds | `client` re-checks token and grant under the lock. `server` (worker) skips that and may write `system` events. |
| Immutability | A database trigger rejects `UPDATE`, `DELETE`, and `TRUNCATE` on `events`. Only a group purge may delete. |
| State cache | The loader keeps folded states in memory, bounded by groups and bytes. A cold fold reads pages. |
| Photo limit | An `attachment.added` for an expense or settlement that already holds `MAX_ATTACHMENTS_PER_OWNER` (5) photos that are not removed gets `ATTACHMENT_LIMIT` (`attachments/presence.ts`). An `entity.rolled_back` that brings a removed photo back counts too. An `attachment.added` inside an import batch gets `BATCH_INVALID`. It is an API rule, not a projection rule, so a fold still reads old logs. |
| Receipt size | The fold refuses an item split over `MAX_RECEIPT_ASSIGNEE_ENTRIES` (2,000 member entries over all lines) on create, update, and `expense.items_assigned`. The reference fold agrees. |
| Receipt work | Each `expense.items_assigned` takes units from the group and IP budgets `rate.receiptWorkPerGroup` and `rate.receiptWorkPerIp` (40,000 a minute). The cost is the entries of the target receipt, at least 1 (`receiptWorkUnits`). It is taken just before the event applies. Over budget gives 429 with `Retry-After`, and the whole push rolls back. |
| Instance caps | `security/instance.ts` keeps two totals: event bytes (`quota.maxInstanceStorageBytes`, checked by a push) and attachment file bytes (`quota.maxInstanceAttachmentBytes`, checked by an upload). A full file store refuses uploads only. |

### 5.3 Database tables

Columns are in [03 section 2](03-data-model.md#2-server-tables). Migrations `0000` to `0007` are in `apps/api/drizzle`.

| Table | Role | Migration |
|---|---|---|
| `groups` | Token hash, name, currency, PIN hash, head seq, bytes, activity, delete marks | 0000, 0007 |
| `devices` | Device ids seen per group | 0000 |
| `events` | The immutable log. All other state derives from it. | 0000, 0001 |
| `pin_grants` | Grant hashes per group | 0002, 0004 |
| `recurring_bills` | Next due date per bill, for the worker query | 0003 |
| `recurring_occurrences` | Run dates already posted (one expense per run) | 0003 |
| `fx_rates` | Public rates filled by the worker | 0005 |
| `attachment_objects` | Ledger of stored files | 0006 |
| `deleted_groups` | Two hashes of a deleted group | 0007 |

### 5.4 Live stream hub

```mermaid
flowchart LR
  app["Append commit"] -->|"NOTIFY balance_group_head"| pg[("PostgreSQL")]
  pg --> lis["One LISTEN connection<br/>per API process"]
  lis --> hub["Stream hub"]
  hub -->|"head seq only"| s1["Stream 1"]
  hub --> s2["Stream 2"]
  hub -.->|"timer poll when LISTEN is down"| pg
```

| Rule | Detail |
|---|---|
| No data | The stream sends the head seq. Devices pull events. |
| Recheck | Each notice and each recheck interval re-reads the token and grant. A bad one closes the stream. |
| Caps | Per group, per IP, per process, plus an open budget per IP. Over a cap gives 429. |
| Shutdown | `streamHub.close()` ends streams first. Devices reconnect. |

### 5.5 Receipt scan (server path)

The server scan is optional. It is on only when `SCAN_RUNTIME_URL` is set (`config/scan.env`). The default scan runs on the device (section 7.2). Jobs live in the memory of one API process.

```mermaid
flowchart TB
  post["POST /groups/id/scan<br/>raw image"] --> auth["groupAuth, IP budget<br/>scan IP key"]
  auth --> early["admission:<br/>active jobs, GPU seconds,<br/>queue, group quota"]
  early -->|"refused"| r429["429 or 503<br/>no body read"]
  early --> slot["body slot, capped read,<br/>deadline"]
  slot --> img["magic bytes, no metadata,<br/>side and pixel limits"]
  img --> sub["submit: take quota,<br/>queue job"]
  sub --> fq["fair queue<br/>one list per IP key"]
  fq --> run["runtime adapter<br/>one image, one call"]
  run --> out["parse, build draft,<br/>check ScanJobResponse"]
  out --> job[("job table<br/>memory")]
  get["GET /groups/id/scan/jobId"] --> job
  job -->|"first read of a finished job"| gone["job dropped"]
```

| Part | File | Rule |
|---|---|---|
| Adapter | `scan/runtime.ts` | OpenAI-compatible chat call to `SCAN_RUNTIME_URL`. The URL is operator config only. A 400, 415, or 422 gets one retry without `response_format`. The switch is kept only when the first 4 KiB of the error body name `response_format` or `json_schema`. |
| Active job caps | `scan/service.ts` | `scan.maxActiveJobsPerIp` (1) and `scan.maxActiveJobsPerGroup` (2) count queued and running jobs. Over a cap gives 429 `rate_limited` before the body is read. |
| Fair queue | `scan/service.ts` | One list per IP key. `pump` takes the first job of the first key, then moves that key to the back. A new client waits behind at most one job of each other key. |
| GPU seconds | `scan/gpu-budget.ts` | `scan.gpuSecondsPerIp` (600 an hour). A job charges the seconds it ran when it ends, win or fail. A key may start a job while its bucket is above zero, so debt delays the next job. Debt is capped at one window. |
| Scan IP key | `scan/ip-key.ts` | IPv4 as is. An IPv6 `/64` key becomes its `/56`. Requests, body slots, active jobs, and GPU seconds all use it. |
| Quota | `scan/service.ts` | `scan.perGroupPerDay` (20). A `runtime_unavailable` failure gives the scan back. |
| Queue | `scan/service.ts` | `SCAN_CONCURRENCY` run at once, `SCAN_QUEUE_LENGTH` wait, `scan.maxRetainedJobs` held. A full queue gives 503 `scan_busy`. |
| Job life | `scan/service.ts` | The image is dropped when inference ends. A finished job is dropped at its first read. Every job is dropped `scan.jobTtlSeconds` (600) after it was made. |
| `dropGroup` | `scan/service.ts` | Drops queued, running (aborted), and finished jobs of a group. `group-delete` and `group-security` (link rotation) call it after their commit. |
| Answer check | `scan/output.ts`, `scan/service.ts` | The service parses the whole job answer with `ScanJobResponse` before it stores it. A failed parse is `bad_output`. A difference out of the money range leaves out `difference_minor`. |

Settings: `config/scan.env` (`SCAN_RUNTIME_URL`, `SCAN_MODEL`, `SCAN_API_KEY`, `SCAN_TIMEOUT_SECONDS`, `SCAN_CONCURRENCY`, `SCAN_QUEUE_LENGTH`, `SCAN_RESPONSE_FORMAT`) and the `scan` section of `config/limits.json`. The design is in [02 section 5h](02-architecture.md#5h-receipt-scan-d33-on-the-device-d20-on-the-server).

### 5.6 Config and limits loading

| Source | Read by | When |
|---|---|---|
| `config/api.env` as process env | `loadConfig` | At start. Refuses placeholder passwords unless `API_ENV=development`. |
| `config/limits.json` (path in `LIMITS_FILE`) | `loadLimits` | At start. Zod strict schema. Keys with `_` are comments. |
| `config/scan.env` as process env | `scan/config.ts` | At start. Not set means the scan is off. |
| `DEFAULT_LIMITS` in `config.ts` | Tests, missing optional keys | A test keeps it equal to `limits.json`. |
| `DATABASE_URL` and `API_ENV` of `config/migrate.env` | `loadMigrateConfig` | By the migration job only (`db/migrate.ts`). It reads nothing else, so the `migrate` service holds no filler values. |
| `packages/schema/src/limits.ts` | API, core, web, worker | Compiled in. Shape limits and fixed caps. |

## 6. apps/worker

```mermaid
flowchart TB
  start["start: first tick, then each interval"] --> once["once()"]
  once --> r["rates job"]
  once --> g["attachment clean up"]
  once --> t["retention job"]
  once --> bills["bill tick: runTick"]
  r -.->|"error logged, ignored"| join["await all"]
  g -.-> join
  t -.-> join
  bills --> hb["heartbeat file"]
  bills --> join
  bills --> ap["appendInTransaction<br/>caller server, system author"]
```

| Job | Does | Switch | Needs object storage |
|---|---|---|---|
| Recurring bills | Posts due runs through the append path with catch up | Always on | No |
| Rate fetch | Backfills and fetches daily rates into `fx_rates`. A quote that moves by more than `rateFetch.maxDailyMoveFactor` against the last stored day is logged and not stored (`rates/band.ts`). See the re-anchor rule below. | `RATES_ENABLED` | No |
| Attachment clean up | Deletes files with no `attachment.added` after the grace time | `ATTACHMENT_GC_ENABLED` | Yes |
| Retention and interrupted purges | Warns, marks, and purges inactive groups. Finishes crashed purges. | `GROUP_RETENTION_ENABLED` and `retention.enabled` in `limits.json` | Yes |

| Failure isolation | Detail |
|---|---|
| Each job never throws | `createWorker` wraps each job in try and catch. It logs a code only. |
| Jobs run beside the bill tick | A slow provider or store cannot hold up the bills. |
| Heartbeat | Written after a completed bill tick. It does not depend on the other jobs. |
| Per bill lock | `pg_try_advisory_xact_lock` per bill. Two workers share the due bills. |
| Per bill failure | A failed bill is reported. Later runs of that bill wait for the next tick. |
| Storage opened late | Jobs open object storage on first run. A store that is down does not stop start up. |

The worker uses the same validated append path as a push. It passes `SERVER_CALLER` and `allowSystemAuthor: true`. Quota and instance caps apply.

| Rate band re-anchor | Detail |
|---|---|
| Memory | `applyBand` keeps refused quotes for each base and quote. The rate job holds this map between runs. A restart clears it and only delays a re-anchor. |
| Rule | The third refused day in a row, with all three rates within the band of each other, becomes the new reference. The worker logs `rate band re-anchored`. |
| Reset | A day that passes the band clears the count of that quote. |

Other worker settings: `WORKER_TICK_SECONDS`, `WORKER_BATCH_SIZE`, `WORKER_HEALTH_FILE`, `RATES_PROVIDER_URL`, `RATES_BACKFILL_DAYS`, `RATES_PUBLISH_UTC`, `ATTACHMENT_GC_*`.

## 7. apps/web

| Folder | Content |
|---|---|
| `app` | Shell, route table, guards, link token reader, service worker registration |
| `screens` | One folder per screen group, wired in `screens/index.tsx` |
| `features` | Logic per area: expenses, export, import, attachments, currency, pay, presets, recurring, roster, settlements, summary, retention, activity, receipt-assign, scan |
| `components` | Shared parts: shell, bottom nav, sync pill, update banner |
| `sync` | Engine, push, pull, outbox, lock, backoff, notices, rate hook |
| `group` | Group on this device: session, local store access, security, join, delete |
| `api` | HTTP client, stream client, attachment upload, rates, group delete |
| `fx` | Local rate cache over the `fx_rates` store |
| `i18n` | `en.ts` plus one `en.<area>.ts` file per area |
| `styles` | `tokens.css`, `base.css`, `components.css`, one CSS file per area |
| `db`, `state` | Dexie schema and device id. Small external stores. |

### 7.1 Client data

```mermaid
flowchart TB
  ui["Screens<br/>useLiveQuery"] --> cmd["Feature actions<br/>build event"]
  cmd --> ob[("outbox")]
  ob --> push["push"]
  push -->|"POST events"| net(["API"])
  net -->|"GET events"| pull["pull"]
  stream["stream client<br/>head notices"] --> eng["Sync engine"]
  timer["60 s timer"] --> eng
  eng --> push
  eng --> pull
  pull --> ev[("events")]
  pull --> hook["after pull hooks<br/>rates, uploads"]
  hook --> fx[("fx_rates")]
  hook --> blobs[("blobs, attachments")]
  ev --> fold["core fold<br/>applyEvents + applyPending"]
  ob --> fold
  fold --> ui
```

| Store | Role |
|---|---|
| `groups` | Group row with token, grant, cursor seq, selected member |
| `meta` | Device id, active group id, settings, pending link token |
| `events` | Confirmed log by `[group_id+seq]` |
| `outbox` | Pending, sending, confirmed, rejected events |
| `attachments`, `blobs` | File metadata and local files with upload state |
| `fx_rates` | Cached provider rates, shared by all groups |
| `conflicts` | Conflict notices, with a per device `seen` flag |

| Sync part | Detail |
|---|---|
| Lock | One engine per group across tabs. Web Locks, or an IndexedDB lease. |
| Pull | One transaction stores a gapless page and the cursor. |
| Stream | `fetch` reader of SSE. Falls back to a 60 second pull. |
| Backoff | Exponential, 1 second up to 5 minutes. |
| Photo queue offline | `runUploadQueue` makes no attempt and sets no timer when the device is offline. A photo never reads `uploading` while offline. |
| Photo queue start | `kickUploads` runs when the sync engine starts for a group (once for each group, before the first pull), after a photo is picked, after a scan save, and after each pull (`withUploads`). A photo left `uploading` by a closed tab goes back to `queued`. |
| Stops | Engine stops on 401, 403 `pin_required`, and 410. A 410 removes the group data. |
| State cache | `loadConfirmedState` keeps up to 4 groups in memory. It folds only newer events. |

### 7.2 Routing, service worker, conventions

| Topic | Detail |
|---|---|
| Router | `react-router-dom`. Table in `app/routes.tsx`: entry routes, group routes, not found. |
| Guard | `RequireMember` reads the session. No group goes to `/`. No member goes to `/who`. A deleted group goes to `/deleted`. |
| Service worker | `vite-plugin-pwa` generates it. Precache of `js`, `css`, `html`, `svg`, `png`, manifest. |
| Update | `registerType: prompt`. `skipWaiting` and `clientsClaim` are off. The member taps update. |
| No API cache | `/v1/` is denied in the navigate fallback. The only runtime cache is the on-device reader. Its route matches `sameOrigin` and a path that starts with `/ocr/7.0.0/` only. It is `CacheFirst` with Cache Storage `balance-ocr-<version>`. |
| On-device reader (D33) | `apps/web/ocr-assets.ts` copies the `tesseract.js` loader and worker, the core, and the English data into `ocr/<version>/` of the build. They are not in the main bundle and not in the precache (`globIgnores: ['ocr/**']`). `features/scan/ocr/`: `constants.ts` (version, file sizes, limits), `assets.ts` (cache check, first download with progress), `prepare.ts` (grey, upscale), `engine.ts` (worker wrapper: idle end, timeout, cancel), `run.ts` (image, reader, `parseReceiptText`). The scan screen chooses the path. About 7 MB on first use. |
| Reader file hashes | `OCR_FILES` pins a SHA-256 for each reader file. `ocr-assets.ts` stops the build on a mismatch. `downloadReader` hashes each file and throws `integrity` before `cache.put`. |
| Code splitting | `app/routes.tsx` loads rarely used screens with `lazyScreen` (`app/lazy.tsx`): activity, members, presets, recurring, settings, summaries, pay, unlock, export and print, JSON import, Splitwise import, scan, receipt assign. Home, balances, and the expense screens stay in the first load. Every chunk is in the Workbox precache (`globPatterns` covers `assets/*.js`), so an unopened screen still opens offline. A chunk that fails to load shows a message with a retry (`LazyBoundary`). The loading text has `role="status"` and appears after 150 ms. `vite.config.ts` marks `@balance/core` and `@balance/schema` as free of import side effects so unused readers stay out of the first load. New screens: use `lazyScreen` unless they are first-load screens, and import them by file, not through `screens/index.tsx`. |
| Strings | All text from `i18n`. New strings go in a new `en.<area>.ts`. English only. |
| Styles | Plain CSS with tokens. No inline `style` attributes. CSP is strict. |
| Request rule | No third-party request. `tools/ci` audits the built app. |

| Secret | Where it lives |
|---|---|
| Group token | `groups.token` in IndexedDB. Arrives in the URL fragment, then removed. |
| PIN grant | `groups.grant` in IndexedDB. Sent as `X-Pin-Grant`. |
| Pending token and grant | `meta` keys while joining. Cleared after save. |
| Rotation in flight | `groups.next_token`, `next_grant`, `next_call_until`. |
| Device id | `meta` key `device_id`. |

## 8. Cross-cutting

### 8.1 Identity and access

| Item | Made by | Stored where | Used for |
|---|---|---|---|
| Group token | Creator device, 128 bits | Device IndexedDB. Server keeps SHA-256 only. | `Authorization: Bearer` on every call |
| PIN | Member | Server keeps a scrypt hash | Proves a device may use the group |
| PIN grant | Device after unlock, 128 bits | Device. Server keeps SHA-256 per group. | `X-Pin-Grant` header when a PIN is set |
| Device id | Device, random | `meta`, `devices` table | Event authorship trace, `X-Device-Id` |
| Member selection | Member on "Who are you" | `groups.selected_member_id` | Author of new events. Not a login. |

### 8.2 Errors and status codes

Status codes and push statuses are in [02 section 7](02-architecture.md#7-api-surface). Error bodies are `{ error: { code, message, issues? } }`. Messages never hold request data. Auth failures all give the same 401.

| Code | Meaning |
|---|---|
| 400 | Invalid JSON or request |
| 401 | Uniform auth failure |
| 403 | `pin_required` |
| 410 | `group_deleted` |
| 413 | Body too large |
| 422 | Events rejected, or data that the database cannot store |
| 429 | Rate budget, stream cap, or PIN budget. Has `Retry-After`. |

### 8.3 Limits and config files

| File | Holds | Read at |
|---|---|---|
| `packages/schema/src/limits.ts` | Shape limits: string lengths, push 200, pull 500, PIN 6 to 12, import caps | Compile time, every package |
| `config/limits.json` | Operator limits: rate budgets, quota, streams, uploads, retention, scan, rate band | API and worker start |
| `config/*.env` | Ports, URLs, secrets, job switches | Process start |

Which file wins: both apply. A request must pass the schema limit and the quota. The stricter one refuses it. The JSON file cannot raise a schema limit. For example, members per group is 200 in both files.

| Topic | Rule |
|---|---|
| Money | Integer minor units. No floats. `allocate` uses largest remainder. |
| Rates | Decimal strings, at most 10 significant digits, converted with integer math. |
| Time | `core` takes dates and times as input and has no clock. |
| Server time | `server_ts` is set once per push. `client_ts` is for display only. |
| Worker time | One `now` per tick from `options.now`. Retention uses the database clock. |
| Group time zone | Stored on the group. Dates of events are plain `YYYY-MM-DD`. |
| Logging | JSON lines with level and message. Error logs use class name and SQLSTATE only. |
| Privacy | No token, PIN, name, or amount in logs. Caddy keeps no access log. |

## 9. Test architecture

| Layer | Where | Tool | Notes |
|---|---|---|---|
| Unit | `packages/*/test`, `apps/*/test` | Vitest | One Vitest project per package |
| Property | `packages/core/test/**/properties.test.ts`, `web/test/sync/property.test.ts` | fast-check | Shares sum to total. Fold and transfer laws. |
| Reference fold | `packages/core/test/projection/reference` | Vitest | Simple second fold. Compared on random programs. |
| API on PGlite | `apps/api/test`, `apps/worker/test` | Vitest, PGlite | Real migrations, in memory Postgres |
| Web with fake server | `apps/web/test` (`sync/fake-server.ts`, `fake-stream.ts`) | Vitest, jsdom, fake-indexeddb | Sync, screens, export round trip |
| End to end | `tests/e2e/specs` | Playwright | Real API on PGlite, memory object storage, built web app |
| Docs and requests | `tools/docs`, `tools/ci` | Vitest | Linter and request audit have own tests |
| Privacy guards (F12, M5-14) | `tools/ci/test/privacy-guards.test.ts`, `packages/schema/test/privacy-fields.test.ts`, `tools/docs/test/release-wording.test.ts` | Vitest | See the scope table below. Lists: `tools/ci/privacy-guards.config.json`, `tools/docs/docs-lint.config.json`. |

| Privacy guard | Scope |
|---|---|
| Dependency deny-list | Every package name in every workspace `package.json` (all four dependency fields), and every package name in `pnpm-lock.yaml`, direct or not. Groups: analytics, ads, tracking, error reporting. |
| Origin scan | Every `http://` or `https://` text (also comments and strings) in `apps/web/src`, `apps/web/index.html`, `apps/web/public`, `packages/core/src/payment`, `config/Caddyfile`, `config/security-headers.caddy`. It also flags `ws://`, `wss://`, `//host`, and `'https:' +`. |
| Built output scan | `apps/web/dist`, including the reader files in `ocr/`. Skipped when the folder is absent. Three dead jsdelivr defaults of the reader are allowed, each by file name. |
| CSP sources | Only `'self'`, `'none'`, `data:`, `blob:`, and `'wasm-unsafe-eval'` in `config/security-headers.caddy`. |
| Field words | No event or API schema field name holds email, phone, address, or similar words. |
| Release wording | Docs lint rules in `tools/docs`. |

The e2e harness is `tests/e2e/harness`. It starts three servers.

| Harness server | Role |
|---|---|
| API | The real app on PGlite |
| Control server | Runs one worker tick with a clock that the test sets |
| Static server | Serves the built web app with the real security headers |

The check set is in [08 Handoff section 4](08-handoff.md#4-check-set). Run one package with `pnpm vitest run --project @balance/core`.

## 10. Build and deploy

| App | Build | Start |
|---|---|---|
| `apps/web` | `vite build` to `apps/web/dist` | Static files behind Caddy |
| `apps/api` | No build step. Image target `api` | `node --import tsx src/main.ts` |
| `apps/worker` | No build step. Image target `worker` | `node --import tsx src/main.ts` |
| Migrations | `drizzle-kit generate` | One-shot `migrate` service before `api` and `worker`. `runMigrations` also runs at their start and finds nothing to do. |

```mermaid
flowchart LR
  env["config/*.env"] --> comp["deploy/compose.yaml"]
  comp --> pre["preflight<br/>placeholder check"]
  pre --> pg[("postgres")]
  pre --> minio[("minio")]
  pg --> mig["migrate<br/>one-shot"]
  mig -->|"migrations"| pg
  mig --> api["api"]
  minio --> init["minio-init<br/>one-shot, bucket user"]
  init --> api
  init --> wk
  mig --> wk["worker"]
  minio --> api
  build["vite build<br/>in the web image"] --> dist["apps/web/dist"]
  dist --> caddy["web<br/>Caddy, only published ports"]
  api --> caddy
  caddy -->|"/v1"| api
```

| File | Role |
|---|---|
| `deploy/compose.yaml` | Services `preflight`, `postgres`, `minio`, `minio-init`, `migrate`, `api`, `worker`, `web`, two networks, four volumes. Only `web` publishes ports. `minio-init` makes the bucket and a user that may use only that bucket (never run). |
| `deploy/compose.scan.yaml` | Optional overlay. Service `scan-runtime` (Ollama, version tag `0.12.6`, digest to pin by the operator), `mem_limit`, `pids_limit`, GPU reservation, volume `scanmodels`, no published port. It adds a `scan` network. Only `api` and `scan-runtime` join it. `SCAN_NETWORK_INTERNAL=true` makes it internal after the model pull. It loads `config/scan.env` into `api`. Never run. |
| `deploy/Dockerfile` | Targets `api`, `worker`, `web`. Never built (no Docker daemon where it was written). |
| `config/*.env.example` | Templates, also `web.env.example`. Real `config/*.env` files are ignored by git. |
| `config/Caddyfile`, `config/security-headers.caddy` | Proxy, cache rules, CSP |
| `config/limits.json` | Limits for API and worker |
| `.github/dependabot.yml` | Weekly update pull requests: `github-actions`, `npm`, `docker`, `docker-compose` |

Read [deploy/README.md](../deploy/README.md) for the operator steps.

## 11. Not built yet

| Item | Design | State in code |
|---|---|---|
| Second rate provider (O5, M3-02) | 02 section 1 | One adapter: `apps/worker/src/rates/frankfurter.ts`. |
| `config/rates.yaml` | 02 section 9 | Missing. Rate settings are in `worker.env`. |
| Server `/export` | 02 section 7 | Not built. Export is made on the device. |
| UPI handle | 08 section 6 | Needs a schema change. |
| Recurrence interval and count | 08 section 6 | In `core` only. Not in the event schema. |
| Activity log and JSON export of import batches | 08 section 6 | Web items. They still read raw batch events. |
| Receipt languages other than English | D33 | One table file for each language in `packages/core/src/receipt/text`. |

Built but never run:

| Item | Detail |
|---|---|
| Image builds and compose stack | `deploy/Dockerfile` and all compose services exist. MinIO image has no digest. |
| Caddy | `web` service and `config/Caddyfile` exist. |
| Scan overlay | `deploy/compose.scan.yaml` and `config/scan.env.example` exist. The Ollama digest is not pinned. The model tag is not confirmed. |

## 12. Notes for readers

| Topic | Note |
|---|---|
| Version of facts | Read from the tree on 2026-12-05, after the M5 fix round. |
| Not run | Test suites were not run for this document. |
| Not verified | Caddy config, Docker images and compose stack, payment link formats, and live provider calls. |

## 13. Settled on 2026-12-05

These were differences between the design (02) or the handoff (08) and the code. Each is now fixed in the document named. Nothing is open.

| # | Topic | Settled how |
|---|---|---|
| 1 | API and rate provider | 02 section 1 no longer draws the API call. Only the worker calls the provider. |
| 2 | Projection stores | 02 section 3 and 03 section 6 say the stores are declared, never written. Persisted stores are kept as "Planned, not built". |
| 3 | Command layer | 02 section 3 says it writes the outbox only. |
| 4 | Service worker cache | 02 section 3 says shell precache only. Files live in the Dexie `blobs` store. |
| 5 | Local store names | 02 section 3 lists `fx_rates`. |
| 6 | Compose services | 02 section 9 lists `preflight`, `postgres`, `minio`, `migrate`, `api`, `worker`, `web`. The old list was out of date (the compose file has since gained `migrate`, `api`, `web`). |
| 7 | Compose location | 02 section 9 names `deploy/compose.yaml` and `deploy/Dockerfile`. |
| 8 | Env examples | 02 section 9 lists the `config/*.env.example` files, including `web.env.example`. |
| 9 | Scan config | 02 section 9 marks `scan.env`, `compose.scan.yaml`, and the scan quota as planned, M5, not built. |
| 10 | Scan routes | 02 sections 5h and 7 mark `/scan` routes as planned, M5, not built. |
| 11 | Schema content | 02 section 2 says schema also holds limits, id and text helpers, and lists. |
| 12 | App imports | 02 section 2 states the worker exception and the test exceptions. |
| 13 | Layering check | Now enforced by `eslint.config.js` and `tools/ci/test/layering.test.ts`. 02 section 2 says so. |
| 14 | Worker image | 08 section 2 now says the images exist and were never built or run. |
| 15 | Migrations | 08 section 2 now says 0000 to 0007. |
| 16 | Where things are | 08 section 7 lists all core modules and the API `attachments` and `storage`. |
| 17 | Web service worker | Not a doc difference. The 08 open item "decide in M3" stays with the orchestrator. The config is `clientsClaim: false`, `skipWaiting: false`, as 02 and 09 say. |
| 18 | S3 rate check | Built. 08 section 6 already says fixed. 02 section 6a lists `RATE_MISMATCH` and `RATE_UNAVAILABLE`. |
| 19 | Settle Up import | Parser, plan, and the wizard source choice are in the tree. Not checked against a real export. |
| 20 | Receipt scan | Sections 5.5 and 7.2 show the scan as built. Rows 9 and 10 above are history: the scan config and routes exist now. |
| 21 | Projection stores | Client schema version 5 drops the six declared stores. The fold stays in memory. |

## 14. Unused or dead code found

For the orchestrator. Each item was checked with a search of `apps` and `packages`. Items marked Done were removed on 2026-12-05.

| Where | What | Evidence | Suggested action |
|---|---|---|---|
| `apps/web/src/db/schema.ts` | Dexie stores `members`, `expenses`, `settlements`, `presets`, `recurring`, `categories` and their row types | Declared in version 1. Nothing writes them. Only the group delete and leave code (`group/security.ts`) clears them. | Either build the persisted projection (02 section 3, planned) or drop the stores in a version 5 upgrade. |
| `apps/web/src/db/schema.ts` | `RateRow` interface | The `rates` store was dropped in version 4. No code uses the type. | Delete the type. |
| `apps/web/src/db/schema.ts` | `OutboxState` value `error` | Legacy from version 1. The version 2 upgrade maps it to `pending`. | Keep until old devices are gone. |
| `apps/api/src/config.ts`, `apps/api/src/app.ts` | `trustProxy` option | Old name for one proxy hop. `trustedProxyHops` replaces it. Config still filled it. Only tests of the old name used it. | Done. Removed from `ApiConfig`, `AppDeps`, and the app. The env name `TRUST_PROXY=true` still works as one hop. The test "prefers TRUSTED_PROXY_HOPS over the old boolean" was removed. |
| `apps/worker/src/index.ts` | Re-export of `activeDaysIn` from `@balance/core` | Only `src/roster.ts` uses it, and it imports from core. No importer of the worker index used it (the e2e harness imports `runTick`, `silentLog`, `upsertSnapshots`). | Done. Deleted. |
| `index.ts` of `schema`, `core`, `api`, `worker` | `PACKAGE` constant | Used only by the smoke tests of `schema`, `core`, and `api`. The worker one had no user. | Worker constant deleted. The other three stay with their smoke tests. |

Web items, removed on 2026-12-05:

| Where | What | State |
|---|---|---|
| `apps/web/src/db/schema.ts` | Dexie stores `members`, `expenses`, `settlements`, `presets`, `recurring`, `categories` and their row types | Done. Client schema version 5 sets the six stores to `null`. `leaveGroupOnDevice` no longer touches them. `apps/web/test/db.test.ts` upgrades a version 4 database and checks that the other stores keep their rows. |
| `apps/web/src/db/schema.ts` | `RateRow` interface | Done. Deleted. |
| `apps/web/src/db/schema.ts` | `OutboxState` value `error` | Kept on purpose. Keep until old devices are gone. |
| `apps/web/src/features/attachments/constants.ts` | `MAX_PHOTOS_PER_OWNER` is a copy of the server limit | Already done. It is an alias of `MAX_ATTACHMENTS_PER_OWNER` from `@balance/schema`. |

Closed in the same round (copied values and the migration config):

| Where | What | State |
|---|---|---|
| `apps/web/src/features/import/constants.ts` | Copy of the byte ratio and the row overhead of the API | Done. `PAYLOAD_STORAGE_RATIO` and `EVENT_ROW_OVERHEAD_BYTES` live in `packages/schema/src/limits.ts`. The API and the web constants file import them. |
| `apps/api/src/db/migrate.ts` | Loaded the whole API config | Done. It reads `DATABASE_URL` and `API_ENV` only (`loadMigrateConfig`). |
