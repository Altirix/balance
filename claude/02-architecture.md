# 02 Architecture

> Part of the developer docs, which describe how Balance is built. Start with the [developer guide](../docs/guide/developer-guide.md). To use the app, read the [user guide](../docs/guide/README.md).

This document describes the Balance application as it is built. It is for a developer or an operator who is new to the project.
[00 Decisions](00-decisions.md) gives the reason for each choice. Terms are in its glossary.

Related: [01 Features](01-features.md), [03 Data model](03-data-model.md), [04 Algorithms](04-algorithms.md), [05 User flows](05-user-flows.md), [06 Privacy](06-privacy.md), [deploy/README.md](../deploy/README.md) (operator guide).

| Section | Topic |
|---|---|
| 1 | Overview |
| 2 | Workspace map and layering |
| 3 | `packages/schema` |
| 4 | `packages/core` |
| 5 | `apps/api` (routes, append path, tables, config, answers) |
| 6 | `apps/worker` (recurring bills, rates, clean up, retention) |
| 7 | `apps/web` (local store, sync engine, service worker) |
| 8 | Sync and conflict handling |
| 9 | Attachments |
| 10 | Group delete and retention |
| 11 | Security and threat model |
| 12 | Limits and budgets |
| 13 | Receipt scan |
| 14 | Tests |
| 15 | Build and deploy |
| 16 | Known limits: not run for real, and not built |
| 17 | Feature to component map |

## 1. Overview

Balance is a bill-splitting PWA with no accounts. A group link holds a secret token (D01).
Each device keeps a full copy of its groups and works offline (F10). The server stores an immutable event log (D04).

```mermaid
flowchart LR
  subgraph browser["Member device (browser)"]
    pwa["PWA<br/>React, IndexedDB"]
    sw["Service worker<br/>precache, reader cache"]
    idb[("IndexedDB")]
  end
  proxy["Reverse proxy<br/>Caddy"]
  api["API process<br/>Hono on Node"]
  worker["Worker process<br/>tick loop"]
  pg[("PostgreSQL")]
  obj[("Object storage<br/>folder or S3")]
  rates["Rate provider<br/>Frankfurter"]
  claude["Claude API<br/>hosted scan, optional"]
  pay["Payment apps"]
  pwa --- idb
  pwa --- sw
  pwa -->|"HTTPS, JSON, SSE"| proxy
  proxy -->|"HTTP /v1"| api
  api -->|"SQL, LISTEN"| pg
  api -->|"S3 API, SigV4"| obj
  worker -->|"SQL"| pg
  worker -->|"S3 API"| obj
  worker -->|"HTTPS GET, once a day"| rates
  api -.->|"HTTPS, off by default"| claude
  pwa -.->|"deep link only, no server call"| pay
```

| Part | Runs as | Talks to | Protocol | Decision |
|---|---|---|---|---|
| PWA | Browser tab | API through the proxy | HTTPS JSON. SSE read by `fetch`. | D02, F10 |
| Service worker | Browser worker | Cache Storage | Workbox precache of the app shell. A `CacheFirst` route for the on-device reader files. | D24 |
| API | `apps/api/src/main.ts` | PostgreSQL, object storage, Claude API | SQL (node-postgres), S3 API, HTTPS | D01, D06 |
| Worker | `apps/worker/src/main.ts` | PostgreSQL, object storage, rate provider | SQL, S3 API, HTTPS | D18, D12 |
| PostgreSQL | Container | API, worker | SQL. The API also uses `LISTEN` and `NOTIFY`. | D04 |
| Object storage | Container or folder | API, worker | S3 API, or the local file system | D19 |
| Reverse proxy | Caddy, compose service `web` | Static files, API | Config in `config/Caddyfile` | D24 |
| Rate provider | External, no key | Worker only | HTTPS. The API never calls it. | D12 |
| Claude API | External, hosted by Anthropic (optional, off by default) | API only, when `SCAN_PROVIDER=anthropic` | HTTPS Messages API at `api.anthropic.com` | D20 (section 13.2) |
| Payment apps | Apps on the device | Nobody on the server side | Deep link opened by the device | D22 |

| Core rule | Detail |
|---|---|
| One append path | Client pushes and worker posts both use `appendInTransaction`. |
| No calls between processes | The API and the worker share the database. They never call each other. |
| No projection table | The server folds group state from the log in memory, in a bounded cache (D04). |
| Same fold on both sides | Client and server use the reducer of `packages/core` (D17). |
| Data by pull only | The live stream sends a head seq. Devices then pull events (D08). |
| No third party | The browser talks to its own origin only. CSP enforces it (D24). |

## 2. Workspace map and layering

The repository is a pnpm workspace: `packages/*`, `apps/*`, `tools/*`, `tests/*`.

| Package | Name | Purpose | Entry points (`exports`) | Depends on |
|---|---|---|---|---|
| `packages/schema` | `@balance/schema` | Zod schemas, limits, ids, fixed lists | `.` | `zod`, `uuidv7` |
| `packages/core` | `@balance/core` | Pure money and event logic | `.` | `schema` |
| `packages/receipt-reader` | `@balance/receipt-reader` | Pure receipt reading: camera guidance, OCR post-processing, layout reader, compare of two readings | `.` | `core`, `schema` |
| `apps/api` | `@balance/api` | HTTP API and event store | `.` (tests, eval), `./store` | `core`, `schema` |
| `apps/worker` | `@balance/worker` | Tick loop and jobs | `.` | `api/store`, `core`, `schema` |
| `apps/web` | `@balance/web` | PWA, built by Vite | none | `core`, `receipt-reader`, `schema` |
| `tools/docs` | `@balance/tools-docs` | Docs linter `lint:docs`: Mermaid, em dashes, sentence length, release wording | none | none |
| `tools/ci` | `@balance/tools-ci` | Request audit `audit:requests`, privacy guards, layering, deploy config tests | none | none |
| `tests/e2e` | `@balance/e2e` | Playwright harness and specs | none | `api`, `core`, `schema`, PGlite (dev) |
| `tests/eval` | `@balance/eval` | Scan model evaluation script for the operator (O10). Not part of the test run. | none | `api`, `receipt-reader`, `schema` |
| `tests/fixtures` | none | Sample files: `splitwise`, `settleup`, `receipts` | none | none |

| Folder (not a package) | Content |
|---|---|
| `config` | Env examples, `limits.json`, Caddy files |
| `deploy` | Compose files, Dockerfile, operator guide |
| `docs` | This documentation |
| `.github` | CI workflow, Dependabot |

```mermaid
flowchart TB
  schema["packages/schema"]
  core["packages/core"]
  reader["packages/receipt-reader"]
  api["apps/api"]
  worker["apps/worker"]
  web["apps/web"]
  e2e["tests/e2e"]
  evalpkg["tests/eval"]
  core --> schema
  reader --> core
  reader --> schema
  api --> core
  api --> schema
  web --> core
  web --> reader
  web --> schema
  worker -->|"only @balance/api/store"| api
  worker --> core
  worker --> schema
  e2e -.->|"dev"| api
  evalpkg --> api
  evalpkg --> reader
  evalpkg --> schema
```

| Layering rule | Detail |
|---|---|
| `schema` imports no workspace package | It imports `zod` and `uuidv7` only. |
| `core` imports `schema` only | No other workspace import, so never the receipt reader. |
| `receipt-reader` imports `core` and `schema` only | The ledger never reads pixels or OCR text. |
| `core` and `receipt-reader` are pure | No I/O, no clock, no random. Inputs give outputs. No `node:` import, no `Date.now`, no `Math.random`. |
| Apps do not import apps | One exception: `worker` imports `@balance/api/store`. That entry holds the database and append path, no HTTP code. |
| `web` imports no app | It never imports `api` or `worker`. |
| Tests may import more | Worker tests import `@balance/api`. The e2e harness imports two worker files by path: `apps/worker/src/index.ts` and `apps/worker/src/rates/index.ts`. |

| Enforcement | How |
|---|---|
| `package.json` dependencies | pnpm resolves only declared packages. An undeclared import fails. |
| `eslint.config.js` | For each `src` folder: `no-restricted-imports` (workspace packages), `no-restricted-globals` and `no-restricted-syntax` (purity of `core` and `receipt-reader`), and a local rule against relative imports across package roots. The two e2e harness paths are allowed by name. |
| `tools/ci/test/layering.test.ts` | Reads each `package.json` and asserts the allowed workspace graph. |
| `tools/ci/test/lint-purity.test.ts` | Lints probe snippets as `core` and `receipt-reader` files with the real config. Proves that the purity rules fire. |
| `.dependency-cruiser.mjs` | Checks the resolved module graph: `core-never-imports-receipt-reader`, `receipt-reader-imports-only-core-and-schema`, and the other package rules. |
| `tsconfig` | Each package extends `tsconfig.base.json`. No project references. |

## 3. packages/schema

Zod schemas and their types, plus small runtime helpers. `index.ts` loads `zod-config.ts` first.

| Module | Content |
|---|---|
| `limits.ts` | Hard limits: string and list lengths, push and pull size, PIN length, import caps, receipt and scan shape limits, byte ratio for quotas. See section 12. |
| `primitives.ts` | Currency code, minor amount, date, timestamp, time zone, rate, split inputs |
| `text.ts` | Label and note normalisation, forbidden characters |
| `ids.ts` | UUIDv7 brands, `newId`, device id, `SYSTEM_DEVICE_ID` |
| `events/*` | Event bodies by area: group, member, expense, settlement, preset, recurring, category, attachment, budget, log |
| `envelope.ts` | Client and stored envelope, `EventBody` union, `EVENT_TYPES`, envelope checks |
| `sync.ts` | Push request, push status, push error codes, pull query and response |
| `groups.ts` | Create group, token and PIN formats, unlock, set PIN, rotate link |
| `group-delete.ts` | Delete and keep requests, typed name check, status codes |
| `rates.ts` | `/rates` query and response. Range at most 120 days. Cache age 900 s. |
| `attachment-upload.ts` | Upload header, error codes, side limit |
| `scan.ts` | `ScanDraft` (with tax codes, coupons, tax groups), job and status responses, failure reasons, the JSON schema the model must follow; the request and answer of the naming call |
| `categories.ts`, `currencies.ts` | Fixed category list with its default sub-categories (D37), currency list |
| `export.ts` | Export file format `balance-export`, version 1 |
| `zod-config.ts` | Turns off the Zod code generation path. A strict CSP then sees no `new Function` (D24). |

## 4. packages/core

Pure functions only. The client and the server share them.

| Module | Purpose | Main functions |
|---|---|---|
| `money` | Integer minor units, currencies | `money`, `add`, `allocate`, `formatMoney`, `parseMoney`, `divRound` |
| `split` | Shares for five methods | `computeShares`, `SPLIT_HANDLERS`, `itemShares`, `itemSplitPreview`, `itemAssignmentIssue`, `splitAmongPayers` |
| `receipt` | Scan draft to item split expense, tap-to-assign, tax codes and tax groups, name likeness, readable item names. Reading receipts is in `packages/receipt-reader`, which core never imports. | `receiptDraftFromScan`, `checkReceiptTotal`, `buildReceiptExpense`, `receiptAssignView`, `itemsAssignedBodies`, `applyItemAssignments`, `scanTaxWarnings`, `inferTaxMode`, `inferTaxCodes`, `attachCoupon`, `readableName`, `knownNames`, `itemNameIdFor` |
| `refund` | Linked refunds of an expense (D39, I29): the link rules the fold checks, the refund state, and the refund plan | `planRefund`, `refundStatus`, `refundOriginal`, `liveRefunds`, `refundLinkViolations` |
| `projection` | Fold of events into state, rollback plan, rate claims | `project`, `applyEvent`, `applyEvents`, `ProjectionBuilder`, `applyPending`, `planRollback`, `stampEvent` |
| `balance` | Net balance per member | `computeBalances`, `applyTransfers`, `checkOverpayment` |
| `simplify` | Fewest transfers (D16) | `simplifyDebts`, `greedyTransfers`, `exactTransfers` |
| `roster` | Member active periods | `leavePeriods`, `rejoinPeriods`, `activeMemberIds`, `defaultParticipants`, `periodChangeImpact` |
| `recurrence` | Recurring schedule and catch-up | `nextOccurrence`, `dueOccurrences`, `buildOccurrenceExpense`, `occurrenceEventId` |
| `preset` | Split presets | `validatePreset`, `applyPreset` |
| `summary` | Spend by member, category (with the breakdown by sub-category), month, day | `summarize` |
| `budget` | Monthly budget IDs and spend against a budget (F15-A4) | `budgetEntityId`, `budgetIdFor`, `budgetReport`, `budgetProgress` |
| `suggest` | Category from an expense description: group history, then a word list (D41) | `categoryHistory`, `suggestCategory`, `descriptionKey`, `keywordSuggestion` |
| `fx` | Rates and conversion | `lockRate`, `chooseRate`, `convertMinor`, `convertExpenseLines`, `crossRate` |
| `payment` | Payment links and handles | `buildPayment`, `paymentOptions`, `epcPayload`, `normalizeHandle` |
| `import` | Splitwise and Settle Up parse and plan | `parseSplitwiseCsv`, `planSplitwiseImport`, `parseSettleUpCsv`, `planSettleUpImport`, `detectImportSource` |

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
| One fold for both sides | The API and the web app use the same `project` and `ProjectionBuilder` (D17). |
| Invariants | Listed in [03 Data model](03-data-model.md) section 7. A failed check throws `ProjectionError` with a code. |
| Copy on write | `Draft` copies a map only on its first write. A push costs one copy per touched map. |
| Gap check | A seq gap throws `SEQ_GAP`. A seq at or below `lastSeq` is a no-op. |
| Receipt size | An item split over `MAX_RECEIPT_ASSIGNEE_ENTRIES` (2,000) throws `RECEIPT_TOO_LARGE` before any allocation. |
| Saved logs | `packages/core/test/projection/saved` holds logs, the state each must fold to, and why damaged copies are refused. The results were checked against a second fold in December 2026. `fold-equivalence.test.ts` compares the ways into the fold on random programs. |

| Shared rule | Value |
|---|---|
| Money | Integer minor units. No floats. `allocate` uses largest remainder (D10). |
| Rates | Decimal strings, at most 10 significant digits, converted with integer maths. |
| Time | `core` takes dates and times as input. It has no clock. |
| Server time | `server_ts` is set once per push. `client_ts` is for display only. |
| Order | The server `seq` orders the log. Client clocks never order anything. |
| Group time zone | Stored on the group. Event dates are plain `YYYY-MM-DD`. |

Algorithms with worked examples are in [04 Algorithms](04-algorithms.md).

## 5. apps/api

### 5.1 Layers

| Layer | Folder | Role |
|---|---|---|
| Entry | `main.ts`, `app.ts` | Load config, migrate, build storage, stream hub, and scan service, then serve |
| Routes | `routes` | `table.ts` declares every `/v1` route in one table, one `route()` call per row: method and path, access class, handler, and options (budget, demo refusal, body or query schema). The other files hold handlers only: `groups`, `events`, `group-security`, `accounts` (passkeys, device codes, SSO), `rates`, `attachments`, `scan`. Refusals are one `REFUSALS` table in `http/errors.ts`; `app.onError` answers them. |
| Auth | `auth` | Token hash, PIN scrypt, `groupAuth` and the account session gate |
| Security | `security` | CORS, rate limits, quotas, instance caps, upload slots, work gate, safe errors |
| Sync | `sync` | State loader with cache, stream hub, head listener, rate check, refused commit memo, wire format |
| Database | `db` | Drizzle schema, client, event store, group security, delete, retention, recurring, head notify, migrate |
| Attachments | `attachments` | Image checks, ledger store, presence check |
| Scan | `scan` | Provider interface and registry, Claude API adapter, job table and fair queue, photo budgets, IP key, image checks, prompt, draft builder |
| Storage | `storage` | Port with S3 (SigV4), filesystem, and memory drivers |
| HTTP | `http` | Route row type and `route()` helper (`route.ts`), JSON error body, capped body reader, safe JSON parse |
| Config | `config.ts`, `constants.ts` | Env and `limits.json` parsing, fixed constants |

### 5.2 One request

```mermaid
flowchart TB
  r["Request"] --> c["CORS<br/>same origin only"]
  c --> h["Header hook<br/>nosniff, no-referrer, no-store unless the route set a cache rule"]
  h --> b["JSON body limit<br/>skipped for attachment PUT and scan POST"]
  b --> a["groupAuth<br/>token hash, delete mark, PIN grant"]
  a --> l["Route rate limit<br/>push, pull, upload, delete"]
  l --> v["Route handler<br/>Zod parse"]
  v --> s["Store call"]
  s --> e["onError<br/>JSON error body, no detail"]
```

| Step | Where | Rule |
|---|---|---|
| Failed auth budget | `groupAuth` | Charged only when the token fails (`authFailure`). A valid token is never refused by it. |
| Deleted group | `groupAuth` | The last token of a deleted group gets 410 `group_deleted`, before the PIN check. |
| PIN | `groupAuth` | When the group has a PIN, every group route needs a valid grant. Else 403 `pin_required`. Only `unlock` skips the grant. |
| Uniform 401 | `groupAuth` | One body for every auth failure. It never says whether a group exists. |
| Public routes | `routes` | `/healthz` has no auth and no budget. `/rates` and `/scan/status` have a per IP budget only. |
| Route table | `app.ts` | Wires each row of `routes/table.ts` in one order: `when` (else 404), access gate, demo refusal, budget, session check, body or query parse, handler. `test/routes/access.test.ts` is generated from the same table. |
| Raw bodies | `app.ts` | The rows marked `raw` (attachment upload, scan image) skip the JSON body limit. Their routes read the body in chunks with their own caps. |

### 5.3 Append transaction

Every write of events goes through `appendInTransaction` in `db/event-store.ts`.

```mermaid
sequenceDiagram
  participant R as Route or worker
  participant E as appendInTransaction
  participant DB as PostgreSQL
  participant F as ProjectionBuilder
  R->>E: events, caller
  E->>DB: SELECT group FOR UPDATE
  E->>E: group deleted? credentials still valid?
  E->>DB: read known ids, run dates, files
  E->>F: load state at head seq
  loop each new event
    E->>E: hash, duplicate, storable, envelope, file, photo limit, batch limit
    E->>DB: rate claim check (client callers only)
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
| Atomic | One bad event rolls back the push. The other events get status `aborted`. |
| Idempotent | Same id and same hash gives `duplicate`. Same id and other hash gives `id_reuse`. |
| Caller kinds | `client` re-checks token and grant under the row lock. `server` (the worker) skips that and may write `system` events. |
| Immutability | A database trigger refuses `UPDATE`, `DELETE`, and `TRUNCATE` on `events`. Only a group purge deletes. |
| State cache | The loader keeps folded states in memory, bounded by groups and bytes. A cold fold reads pages. |
| Photo limit | `attachments/presence.ts`: an owner with `MAX_ATTACHMENTS_PER_OWNER` (5) live photos refuses a sixth with `ATTACHMENT_LIMIT`. A rollback that restores a photo counts too. It is an API rule, not a fold rule, so old logs still fold. |
| Category limit | `categories/limit.ts`: a group with `MAX_CUSTOM_CATEGORIES` (30) categories that are not archived (custom sub-categories count too) refuses a `category.created` with `CATEGORY_LIMIT`. A rollback that brings an archived category back counts too. Events of an import batch are not counted. It is an API rule, not a fold rule, so old logs still fold. |
| File check | An `attachment.added` needs a ledger row with the same id and SHA-256. Else `ATTACHMENT_MISSING` (section 9). |
| Rate claims | A member event that claims a `provider` rate must match the final server rate. Else `RATE_MISMATCH` or `RATE_UNAVAILABLE` ([04 Algorithms](04-algorithms.md) section 4.7). |
| Import batches | A batch may span several pushes, `import.committed` last ([03 Data model](03-data-model.md) section 5b). A refused commit is remembered until the head moves. |
| Receipt work | Each `expense.items_assigned` costs the entries of its receipt, at least 1. Over budget gives 429 and the push rolls back. |
| Instance caps | `security/instance.ts` keeps two totals: event bytes (checked by a push) and attachment bytes (checked by an upload). |

### 5.4 Database tables

Columns are in [03 Data model](03-data-model.md) section 2. Migrations `0000` to `0010` are in `apps/api/drizzle`. The [developer guide](../docs/guide/developer-guide.md#9-changing-the-database-schema) says how they run and how to add one.

| Table | Role | Migration |
|---|---|---|
| `groups` | Token hash, name, currency, PIN hash, head seq, bytes, activity, delete marks, demo flag | 0000, 0007, 0009, 0010 |
| `devices` | Device row of the creator, written when the group is created. Dates only. | 0000, 0010 |
| `events` | The immutable log. All other state derives from it. 0008 adds the entity type `budget`, 0016 `comment`. | 0000, 0001, 0008, 0010, 0016 |
| `pin_grants` | Grant hashes, keyed by group and grant hash | 0002, 0004 |
| `recurring_bills` | Next due date per bill, for the worker query | 0003 |
| `recurring_occurrences` | Run dates already posted (one expense per run) | 0003 |
| `fx_rates` | Public rates filled by the worker | 0005 |
| `attachment_objects` | Ledger of stored files. Quotas count here. 0015 adds `removed_at`. | 0006, 0015 |
| `deleted_groups` | Tombstone: two hashes of a deleted group | 0007 |
| `demo_group` | One row: the current public demo group, its token in clear, and its next reset (section 5.9) | 0009 |
| `push_subscriptions` | Devices that take notifications, with the log position each has heard of (D61) | 0017 |
| `push_keys` | One row: the key pair that signs notifications (D61) | 0017 |

### 5.5 Config loading

| Source | Read by | When |
|---|---|---|
| `config/api.env` (process env) | `loadConfig` | At start. Refuses placeholder passwords unless `API_ENV=development`. |
| `config/limits.json` (path in `LIMITS_FILE`) | `loadLimits` | At start. Strict Zod schema. Keys that start with `_` are comments. |
| Scan keys in `config/api.env` | `scan/config.ts` | At start. No `SCAN_PROVIDER` means the scan is off. `SCAN_PROVIDER=anthropic` needs `ANTHROPIC_API_KEY` (section 13.2). |
| `config/migrate.env` | `loadMigrateConfig` | Migration job only. Reads `DATABASE_URL` and `API_ENV`. |
| `DEFAULT_LIMITS` in `config.ts` | Tests, missing optional keys | A test keeps it equal to `limits.json`. |
| `packages/schema/src/limits.ts` | Every package | Compiled in. |

| `api.env` setting | Default | Rule |
|---|---|---|
| `API_ENV` | `production` | `development` accepts the placeholder passwords and the `memory` store |
| `API_PORT` | none, required | Listen port. The example and the compose stack use `8787`. |
| `API_HOST` | `127.0.0.1` | Listen address. The example sets `0.0.0.0`, for the container network. |
| `DATABASE_URL`, `OBJECT_STORAGE_*` | none | Database and storage. `OBJECT_STORAGE_DRIVER` is `s3`, `filesystem`, or `memory`. |
| `API_MAX_BODY_BYTES` | 1048576 | JSON body limit |
| `API_REQUEST_TIMEOUT_SECONDS`, `API_HEADERS_TIMEOUT_SECONDS` | 30, 30 | Node `requestTimeout` and `headersTimeout`. They cover receiving a request, not a live stream. |
| `TRUSTED_PROXY_HOPS` | 1 in the example | Proxy hops to trust for the client IP. The old `TRUST_PROXY=true` still means one hop. |
| `API_ACK_NO_PROXY` | false | Needed when `API_HOST` is not loopback and no proxy hop is trusted. Else start fails. |
| `CORS_ALLOWED_ORIGINS` | not supported | Start fails if it is set. The app and the API share one origin. |
| `LIMITS_FILE` | `config/limits.json`, relative to the working folder | Path of the limits file |
| `LOG_LEVEL`, `APP_VERSION` | `info`, `0.0.0` | Logging and the `/healthz` version |
| `GROUP_CREATION` | `open` | `open` or `operator`. Start fails for any other value. With `operator`, `POST /v1/groups` answers 403 `group_creation_closed` (D34). |
| `DEMO_GROUP` | `off` | `off` or `on`. Start fails for any other value. With `on`, `GET /v1/demo` exists and the start page offers the public demo group (D36, section 5.9). |

### 5.6 Routes

All paths start with `/v1`. "Token" means `Authorization: Bearer <group token>`. "Grant" means `X-Pin-Grant`, needed only when the group has a PIN. "Session" means `X-Account-Session`, the account session of the device (D52). A signed-in device sends it on every call.

| Method | Path | Purpose | Auth and budget |
|---|---|---|---|
| GET | `/healthz` | Liveness and version | None |
| POST | `/groups` | Create a group. Body holds `group.created`. The server stores the token hash. With `GROUP_CREATION=operator` it answers 403 `group_creation_closed` before it reads the token or spends a budget. | New token, `groupCreate` per IP, `groupCreateGlobal` |
| GET | `/instance` | Public settings: `group_creation`, `open` or `operator` (D34), `demo`, true when the demo group is on (D36), and `accounts`, true when accounts are on (D52). The app reads them on the landing screen. | None, no budget |
| GET | `/demo` | The ID and token of the current public demo group, with `resets_at` and `reset_hours` (D36). Makes the first demo group. Absent (404) with `DEMO_GROUP=off`. | None, `ratesPerIp` |
| GET | `/groups/{id}` | Name, base currency, time zone, head seq, PIN set, `deletion_planned_on`, and `demo` (`resets_at`, `reset_hours`) for the demo group, else null. Also `member_links`, `admins`, and `acting_member_id`, the member of the account that sent the request (D52). | Token, grant |
| POST | `/groups/{id}/events` | Push up to 200 events. Idempotent by event id. A result for each event. | Token, grant, push budget |
| GET | `/groups/{id}/events?after=&limit=` | Pull up to 500 events after the cursor. Returns `next`, `has_more`. | Token, grant, pull budget |
| GET | `/groups/{id}/stream` | Live head notices (section 8.6) | Token, grant, stream caps, open budget |
| PUT | `/groups/{id}/attachments/{attId}` | Upload one WebP or JPEG as the raw body (section 9). 201 new, 200 same file, 409 other file. | Token, grant, upload budget, body slots |
| GET | `/groups/{id}/attachments/{attId}` | Download one file | Token, grant, pull budget (own bucket) |
| POST | `/groups/{id}/unlock` | Body: PIN, new grant, device id. A right PIN stores the grant. | Token, unlock bucket, PIN budgets |
| POST | `/groups/{id}/pin` | Set or change the PIN. Revokes all grants. | Token, grant, push budget, PIN budgets |
| POST | `/groups/{id}/pin/remove` | Remove the PIN. Revokes all grants. | Token, grant, push budget, PIN budgets |
| POST | `/groups/{id}/link` | Rotate the link (D26). Body: new token, new grant, device id. | Token, grant, push budget |
| POST | `/groups/{id}/delete` | Delete for everyone (D27). Body: `confirm_name`. | Token, grant, delete budget |
| POST | `/groups/{id}/keep` | "Keep group" in the retention warning period (O3) | Token, grant, push budget |
| GET | `/rates?from=&to=` | Public rates by date, as decimal strings. Range at most 120 days. `ETag`, `max-age`, 304. | None, `ratesPerIp` |
| GET | `/scan/status` | `enabled`, and when on the provider, `max_photos`, and the public image limits | None, `ratesPerIp` |
| POST | `/groups/{id}/scan` | One receipt photo as the raw body, or several as `multipart/form-data` parts named `photo`, optionally followed by the device's OCR lines (a part named `ocr`). 202 with `job_id`. Absent (404) when the scan is off. | Token, grant, scan budgets (section 13) |
| POST | `/groups/{id}/scan/names` | Item names as printed, in JSON. Answers with a readable name or null for each, in order. No job: the call waits for the model. 503 `scan_busy` when the model gives no answer. Absent (404) when the scan is off. | Token, grant, scan budgets: a call costs one photo |
| GET | `/groups/{id}/scan/{jobId}` | Job status. A finished job answers once, then 404. | Token, grant, pull budget |
| POST | `/accounts/options/create`, `/accounts/options/sign-in` | Passkey options with a one-use challenge, 5 minutes (D52). Absent (404) when `PASSKEY_ORIGIN` is unset. | None, `accountPerIp` |
| POST | `/accounts`, `/accounts/sign-in` | Make an account with its first passkey, or sign in. Body: the passkey answer and a new session made on the device. | None, `accountPerIp` |
| POST | `/accounts/recover`, `/accounts/pair` | Sign in with the recovery code (it is replaced), or with a pairing code from a signed-in device | None, `accountPerIp` |
| POST | `/accounts/device-code` | A new device offers a device code and the hash of a secret it keeps, with a label such as "Firefox on Linux". One use, 5 minutes. 409 when the code is in use. | None, `accountPerIp` |
| POST | `/accounts/device-code/claim` | The new device asks with its code and secret. 202 `waiting` until a signed-in device approves, then the account and its new session. A wrong secret costs an auth failure. | None, `devicePollPerIp` |
| POST | `/accounts/me/device-code/peek`, `/accounts/me/device-code/approve` | A signed-in device reads the label of a scanned code, then approves it. 403 when the code is unknown, used, or out of date. | Session |
| GET, POST | `/accounts/me`, `/accounts/me/...` | The account, passkeys, a new recovery code, a pairing code, sign out, delete | Session. A wrong session costs an auth failure. |
| POST | `/groups/{id}/members/{memberId}/{action}` | `link`, `unlink`, `claim-link`, `admin`, `admin/leave`, `reset`, `reset/vote`, `reset/cancel` (D52). Answers the links of the group. | Token, grant, session for most, push budget |
| GET | `/groups/{id}/security-log` | The newest 100 entries of the account activity of the group (D52) | Token, grant, pull budget |
| GET, POST | `/groups/{id}/push`, `/groups/{id}/push/remove` | The server's key and the members who take reminders; store or remove this device's subscription (D61). 404 with `PUSH_ENABLED=false`. | Token, grant |
| POST | `/groups/{id}/members/{memberId}/remind` | Asks a member to pay (D61). Answers `sent`, `recent` (reminded in the last day), or `off` (no device takes reminders). | Token, grant; the account of a linked member who asks |

The device id travels in the event envelope (`device_id`) and in the unlock, PIN, and link bodies. CORS allows an `X-Device-Id` header, but the client does not send it.

There is no server export route. CSV, print summary, JSON export, and the backup ZIP are all made on the device. The ZIP holds the JSON export as `balance.json`, with `attachments.mode` set to `files`. It also holds each photo that the group shows as `files/<attachment ID>.<extension>`. A photo comes from this device, or else from the server. A restore from a ZIP checks the size and SHA-256 of each file against its event. It replays the history first. Then the photos go through the normal upload queue with new IDs, and their `attachment.added` events follow. The CSV files are expenses and payments, balances, and budgets. The print summary has a Budgets table.

### 5.7 Answers and error codes

Error bodies are `{ error: { code, message, issues? } }`. Messages never echo request data.

| Push result status | Meaning | Client action |
|---|---|---|
| `inserted` | New event with seq | Confirm |
| `duplicate` | Same id and same payload hash | Confirm with the original seq |
| `id_reuse` | Same id, other payload hash | Reject. Client bug. |
| `invalid` | Schema, invariant, or API rule fails. `code` names it. | Reject with reason. See the table below. |
| `quota` | Group quota is full | Hold and tell the member |
| `aborted` | Valid alone, but another event of the push failed | Send again without the failed events |

| Push error codes (`PUSH_ERROR_CODES` in `packages/schema/src/sync.ts`) | Source |
|---|---|
| `WRONG_GROUP`, `GROUP_NOT_CREATED`, `SEQ_GAP`, `OPTIMISTIC_STATE`, `UNKNOWN_ENTITY`, `ENTITY_EXISTS`, `ENTITY_DELETED`, `VERSION_MISMATCH`, `UNKNOWN_REFERENCE`, `ROLLBACK_TARGET_INVALID`, `BATCH_INVALID`, `BATCH_SIZE_LIMIT`, `INVARIANT_VIOLATION` | The fold (`ProjectionError`) |
| `ID_REUSE`, `AUTHOR_NOT_MEMBER`, `SYSTEM_AUTHOR`, `ABORTED`, `ATTACHMENT_MISSING`, `ATTACHMENT_LIMIT`, `CATEGORY_LIMIT`, `BATCH_OPEN_LIMIT`, `RATE_MISMATCH`, `RATE_UNAVAILABLE`, `DEMO_REFUSED` | The API |

| Answer | Meaning | Client action |
|---|---|---|
| 400 | Invalid JSON or request | Bug. Do not retry. |
| 401 `unauthorized` | Uniform auth failure | Hold the outbox. Show the paste field for a new link. |
| 403 `pin_required` | Valid token, no valid grant | Ask for the PIN |
| 403 `demo_refused` | An upload, server scan, PIN change, new link, or delete in the public demo group (D36) | Do not offer it. Do not retry. |
| 403 `group_creation_closed` | `POST /groups` on a server with `GROUP_CREATION=operator` (D34). Also a restore or an import that makes a new group. | Show "New groups are created by the person who runs this server." Do not retry. |
| 408 `attachment_timeout`, `scan_image_timeout` | Body slower than its deadline | Retry with backoff |
| 409 `group_exists`, `token_in_use`, `attachment_conflict` | Id or token already used | Bug, or a new id |
| 410 `group_deleted` | Group deleted (section 10) | Clear the group on this device |
| 413 `batch_too_large` | Too many events or bytes, or more than `sync.maxRateLookupsPerPush` rate lookups | Send smaller batches |
| 413 `quota_exceeded` | Group limit reached | Stop. Tell the member. |
| 413 `instance_full` | Instance cap: groups, event bytes, or (upload only) attachment bytes | Keep events. Try later. |
| 413 `attachment_too_large`, `scan_image_too_large` | Body over its cap | Resize first |
| 415 `unsupported_media_type` | Wrong `Content-Type` | Bug |
| 422 `events_rejected` | At least one event `invalid`. Nothing stored. | Handle each result |
| 422 `data_rejected` | A value the database cannot store | Bug |
| 422 `confirmation_mismatch` | Wrong typed group name | Ask again |
| 422 `attachment_*`, `scan_image_dimensions` | File check failed (section 9, 13) | Mark the photo failed |
| 422 `scan_too_many_photos` | More photos than `max_photos` of `/scan/status` | Send fewer, or read on the device |
| 429 `rate_limited`, `scan_quota_exceeded` | A budget, cap, or slot is full. Has `Retry-After`. | Wait. Nothing was applied. |
| 503 `storage_unavailable`, `scan_busy` | Store down, or scan queue full | Retry later |

| `invalid` code | Cause | Client action |
|---|---|---|
| `ATTACHMENT_MISSING` | The server has no file for an `attachment.added` | The upload queue uploads again, then resends the same event (section 9) |
| `ATTACHMENT_LIMIT` | Owner already holds 5 live photos | Tell the member. The orphan file is cleaned up later. |
| `CATEGORY_LIMIT` | The group already has 30 custom categories that are not archived | Tell the member. Archive a category first. The categories screen stops at 30, so this is rare. |
| `RATE_MISMATCH`, `RATE_UNAVAILABLE` | Provider rate claim does not match the server table, or the table has no final rate yet | Drop a `*.rate_confirmed` and plan again after the next refresh. For an edit, the member picks a manual rate. |
| `BATCH_OPEN_LIMIT` | `quota.maxOpenBatchesPerGroup` open import batches | Finish or roll back an open import |
| `BATCH_SIZE_LIMIT`, `BATCH_INVALID` | Import batch breaks a rule: count, bytes, sender, content, closed | Close with `batch.rolled_back` and plan again |
| `DEMO_REFUSED` | The public demo group takes no import events, `attachment.added`, or payment handles (D36) | Drop the event. The app does not offer these in the demo group. |

### 5.8 Operator tool (`balance-admin`)

A command-line tool in `apps/api/src/admin`, outside the HTTP surface. It reads the same `DATABASE_URL` and `LIMITS_FILE` as the API. It opens one short connection, then exits. It runs through `tsx` like the API: `node --import tsx src/admin/cli.ts`, or `pnpm --filter @balance/api admin`. Operator use is in [deploy/README.md](../deploy/README.md#operator-tool-create-and-manage-groups).

| Command | What it does | Where the work happens |
|---|---|---|
| `groups list` | One row per group. Sorts by created date, last member activity, event bytes, or event count. | One page query on `groups` with a limit, in pages of 200. Name, newest event, and file totals are index probes for the page only. Member and expense counts are `distinct on` over lifecycle events of the page. |
| `groups show <id>` | The same fields, member names, currencies, counts by event type, open import batches. `--events N` prints stored JSON. | Queries for one group. |
| `groups create` | Makes a group and prints the join link once. | `createGroupWithEvents`, the function behind `POST /v1/groups`, with the same request check and the instance caps. |
| `groups delete <id> --yes` | Deletes a group like a member delete. | `deleteGroupByOperator`, then `finishGroupPurge`. Both live in `db/group-delete.ts` with the member path. |
| `stats` | Totals against the caps, groups per month. | Four aggregate queries. |
| `demo status`, `demo reset`, `demo remove --yes` | The public demo group (section 5.9). `reset` needs `DEMO_GROUP=on`. | `readCurrentDemo`, `resetDemoGroup` with `now`, `removeDemoGroup` in `demo/reset.ts`. |

Notes:

- `groups.name` is the name at creation and does not follow renames. The tool reads the newest `group.created` or `group.updated` payload instead, one index probe each. It falls back to the column.
- Member and expense counts come from the newest lifecycle event of each entity. Rollbacks are not applied, because that needs the full projection. The counts are for an overview.
- `last activity` filters and sorts use `groups.last_activity_at`, the clock of the inactive group rule. The `LAST EVENT` column is the newest event of any author.
- Delete shares `markGroupDeleted` and `finishGroupPurge` with the member route and the worker. It takes the same row lock and writes the same mark, tombstone, and notice. The tombstone holds hashes only, so it records no actor. The tool runs in another process, so it cannot drop the in-memory scan jobs of the API. They end by their own time limit.
- Output never holds a token, grant, or PIN hash. A failed query prints the error class and SQLSTATE only.
- Exit codes are listed in [deploy/README.md](../deploy/README.md#list-inspect-and-delete-groups).

### 5.9 Public demo group (D36)

An optional public group that anyone can open from the start page. Off by default (`DEMO_GROUP=off`): no `/v1/demo` route, `demo: false` in `/v1/instance`, no rows. Code in `apps/api/src/demo`.

| Part | Where | Detail |
|---|---|---|
| Pointer | Table `demo_group`, one row (`id = 1`) | Group id, token in clear (the start page hands it out), `reset_at`, `next_reset_at` |
| Flag | `groups.demo` | True for every demo group, current or replaced. Refusals, quota, cap, and retention follow it. |
| Sample data | `demo/seed-data.ts`, built by `demo/seed.ts` | Data only. Built with `computeShares`, `convertExpenseLines`, and `buildReceiptExpense` of `packages/core`, and parsed with `ClientEvent`. Dates are relative to the reset time. |
| Reset | `resetDemoGroup` in `demo/reset.ts` | Callers: `GET /v1/demo` (`missing`), the worker (`due`), `balance-admin demo reset` (`now`) |
| Refusals | `demo/refuse.ts` | `refuseInDemo` after `groupAuth` on the upload, scan, PIN, link, and delete routes. `demoRefusesEvent` in the push route. |

| Reset step, in one transaction | What happens |
|---|---|
| 1 | `pg_advisory_xact_lock(DEMO_LOCK_KEY)`, then read the live demo group again. Stop when the caller's rule does not ask for a new one. |
| 2 | Make a new group (new id and token, `demo = true`) through `createGroupInTransaction`, the create path of `POST /v1/groups`, with the demo quota and no instance cap |
| 3 | Upsert `demo_group` with `next_reset_at = now() + demo.resetHours` (database clock) |
| 4 | Mark the old demo group deleted through `lockAndMarkDeleted`, the operator delete path: tombstone and 410 |
| After commit | Purge every marked demo group with `finishGroupPurge` and no object store (demo groups hold no files). A failure is left to the next reset or the retention job. |

| Rule | Value |
|---|---|
| Group cap | `maxInstanceGroups` counts `demo = false` only. The demo works on a full or closed server. |
| Quota | `demoQuota`: the lower of `quota` and the `demo` section (5000 events, 5 MiB) |
| Retention | Never warns about or deletes a demo group |
| Refused | Uploads, the server scan whatever `SCAN_PROVIDER` is, PIN set and remove, new link, delete, import events, `attachment.added`, payment handles |
| Allowed | Everything else, also "Keep group" and the unlock route (a demo group never has a PIN) |
| Races | Every change takes the advisory lock and reads again under it, so two resets at once make one group |

## 6. apps/worker

### 6.1 Tick loop

```mermaid
flowchart TB
  start["start: first tick, then each interval"] --> once["once()"]
  once --> r["rates job"]
  once --> g["attachment clean up"]
  once --> t["retention job"]
  once --> d["demo reset"]
  once --> bills["bill tick: runTick"]
  r -.->|"error logged, ignored"| join["await all"]
  g -.-> join
  t -.-> join
  d -.-> join
  bills --> hb["heartbeat file"]
  bills --> join
  bills --> ap["appendInTransaction<br/>caller server, system author"]
```

| Job | Does | Switch | Needs object storage |
|---|---|---|---|
| Recurring bills | Posts due runs through the append path, with catch-up (6.2) | Always on | No |
| Rate fetch | Backfills and fetches daily rates into `fx_rates` (6.3) | `RATES_ENABLED` | No |
| Attachment clean up | `collectOrphanAttachments` deletes files with no `attachment.added` after the grace time (section 9) | `ATTACHMENT_GC_ENABLED` | Yes |
| Retention and purges | Warns, marks, and purges inactive groups. Finishes interrupted purges (section 10). | `GROUP_RETENTION_ENABLED` and `retention.enabled` | Yes |
| Demo reset | Replaces the public demo group when `next_reset_at` has passed, or makes the first one (section 5.9). One small read when nothing is due. | `DEMO_GROUP` | No |

| Failure isolation | Detail |
|---|---|
| Jobs never throw | `createWorker` wraps each job. It logs a code only. |
| Jobs run beside the bill tick | A slow provider or store cannot hold up the bills. |
| Heartbeat | Written after a completed bill tick, to `WORKER_HEALTH_FILE` |
| Storage opened late | Jobs open object storage on first use. A store that is down does not stop start up. |
| Time | One `now` per tick. Retention uses the database clock. |

The worker passes `SERVER_CALLER` and `allowSystemAuthor: true` to the append path. Quota and instance caps still apply.

### 6.2 Recurring bills (D18)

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
| Catch-up limit | `MAX_RECURRING_CATCH_UP` (400) runs per bill per tick. The rest post on the next tick. |
| Day 31 | Clamps to month end ([04 Algorithms](04-algorithms.md) section 8) |
| Paused bill | No posts. No catch-up for the paused interval. |
| Foreign currency bill | Uses the stored rate for the run date |
| Event id | Derived from group, bill, and run date. `client_ts` is the run date at 00:00 UTC, so a retry makes the same event. |
| Lock | `pg_try_advisory_xact_lock` per bill, then the group row lock of the append path. Two workers share the due bills. |
| Already posted | A stored event id (I03) or a stored run date (I13) means skip. |
| Failure | A core error stops that bill at that run. It is logged by code. Other bills go on. |

### 6.3 Exchange rates (D12)

The worker fetches public daily rates from Frankfurter (API version 2) once a day. The API serves them at `/v1/rates`. Clients never call the provider.

The server compares a claimed rate with the stored one, so a date must always have the same stored rate. Frankfurter v2 blends many central banks when no provider is named. A blend can change for a past day when one source is late. So the adapter names one reference provider (default `ECB`). It calls the route of that provider, `GET /v2/providers/ECB/rates?base=EUR`, with `date`, or `from` and `to`. The route returns the rates as published. The answer is a flat array of `{date, base, quote, rate}`. The row where `base` equals `quote` (rate 1) is skipped.

Some known currencies are not published by the reference provider. For these, `RATES_FALLBACK=blend` adds one more call, `GET /v2/rates?base=EUR&quotes=...&date=...`, which asks the blended data. Such a rate is stored with `source = frankfurter-blend`. It is stored only for a day on which the reference provider published. It is insert only, so a later blend never replaces it. A reference rate does replace a stored blend rate for the same date and quote. The default is `none`: those currencies have no stored rate, and clients use a manual rate, as with version 1. `fx_rates.source` holds the source of each rate (`frankfurter-ecb`, `frankfurter-blend`). Rows from before version 2 hold `frankfurter` and stay valid. No migration is needed. The public answer of `/v1/rates` names the reference source in its `source` field.

Rates are read from the JSON text, never through a binary float (`json-numbers.ts`). A rate in exponent form (`3.8749e-05`) is written as a plain decimal by moving digits. A rate with more than 10 significant digits, a zero, or a negative one is dropped, not rounded.

| Setting | Default | Meaning |
|---|---|---|
| `RATES_PROVIDER_URL` | `https://api.frankfurter.dev/v2` | Provider base URL with version. Must be https. A `/v1` URL is refused. |
| `RATES_REFERENCE_PROVIDER` | `ECB` | Provider key whose rates are stored. Letters, digits, `.`, `_`, `-`, up to 16. |
| `RATES_FALLBACK` | `none` | `none`: currencies the reference lacks have no rate. `blend`: store them from the blended data, source `frankfurter-blend`. |
| `RATES_BACKFILL_DAYS` | 90 | Days filled on the first run |
| `RATES_PUBLISH_UTC` | `16:30` | Time after which the day is fetched |
| `rateFetch.maxDailyMoveFactor` | 1.5 | Plausibility band in `limits.json` |

The band (`rates/band.ts`) checks every quote before it is stored, for each currency pair on its own, whatever the source. A blend quote that jumps is refused and re-anchored by the same rule as an ECB quote.

| Question | Answer |
|---|---|
| What is compared? | The new rate and the last stored day of the same currency, strictly before the new day |
| What is refused? | A ratio above the factor, or below its inverse |
| What happens then? | The quote is not stored. The worker logs `rate refused` with code, date, and factor. Other quotes of the day are stored. |
| First day of a currency? | No band |
| A range of days? | Checked day by day. A refused quote is not the reference of the next day. |
| A real jump? | On the third refused day in a row, with all three within the band of each other, the quote becomes the new reference. The worker logs `rate band re-anchored`. |
| Reset | A day that passes the band clears the count of that quote. |
| Memory | Refused quotes are held in memory between runs. A restart only delays a re-anchor. |
| Faster accept | Raise the factor for one run, then set it back. |

### 6.4 Worker settings

| `worker.env` setting | Default | Meaning |
|---|---|---|
| `WORKER_TICK_SECONDS` | 900 | Tick interval |
| `WORKER_BATCH_SIZE` | 100 | Due bills read per page |
| `WORKER_HEALTH_FILE` | none (the example sets `/tmp/balance-worker-alive`) | Heartbeat file. None means no file. |
| `RATES_ENABLED`, `RATES_*` | true | Rate job (6.3) |
| `ATTACHMENT_GC_ENABLED` | true | Clean up switch |
| `ATTACHMENT_GC_GRACE_SECONDS` | 86400 | Orphan grace time |
| `ATTACHMENT_GC_BATCH_SIZE`, `ATTACHMENT_GC_MAX_BATCHES` | 100, 20 | Work per tick |
| `GROUP_RETENTION_ENABLED` | true | Retention switch (also `retention.enabled`) |
| `DEMO_GROUP` | off | Demo reset job (section 5.9). Same value as the API. |
| `DATABASE_URL`, `OBJECT_STORAGE_*`, `LIMITS_FILE`, `LOG_LEVEL`, `WORKER_ENV` | | Same meaning as for the API |

### 6.5 Notifications (D61)

| Topic | Rule |
|---|---|
| When | On a change of a group head (PostgreSQL `NOTIFY`), a few seconds after the last one. Each tick catches what a lost notice missed. |
| What | `expense.created` and `comment.added` for those who share or paid the expense, `settlement.created` for the two in it, and reminders. Never the author's own entry. Never an import batch. |
| Position | `push_subscriptions.seen_seq`, moved to the head under the group row lock before the send. Each message is sent at most once. |
| Reminder | The API marks the member's devices. The worker works out the amount when it sends, without upcoming expenses, and sends nothing when the debt is gone. |
| Weekly reminder (D63) | A job of each tick, in groups with `pay_reminders` on, from 9:00 to 12:00 in the group's time zone. A member is due when none of their devices got a reminder in the group in the last 7 days, asked for or not, or in any group in the last day. `reminded_at` is set before the send. An advisory lock makes groups take turns. |
| Gone device | A 404 or 410 of the push service deletes the row. |
| Tap | `public/push-sw.js` opens `/open/:groupId`, which switches to the group and goes to the entry. |

## 7. apps/web

### 7.1 Folders

| Folder | Content |
|---|---|
| `app` | Shell, route table, guards, lazy loader, link token reader, service worker registration |
| `screens` | One folder per screen group, wired in `screens/index.tsx` |
| `features` | Logic per area: activity, attachments, budget, categories, currency, expenses, export, import, pay, presets, receipt-assign, recurring, retention, roster, scan, settlements, summary |
| `components` | Shared parts: shell, bottom nav, sync pill, update banner |
| `sync` | Engine (one state machine per group, with lock, backoff and live stream), push, pull, outbox, notices, conflict analysis, rate hook |
| `group` | Group on this device: session, local store access, security, join, delete |
| `api` | HTTP client with route tables for group posts and public reads, rates, stream client, attachment upload, scan |
| `fx` | Local rate cache over the `fx_rates` store |
| `db`, `state` | One typed IndexedDB store with its version steps (`store.ts`), live queries (`live.ts`) and device id. Small external stores (`state/store.ts`). |
| `i18n` | `en.ts` plus one `en.<area>.ts` per area. English only. |
| `styles` | `fonts.css`, `tokens.css`, `base.css`, `components.css`, `forms.css`, `theme.css`, one CSS file per area |

### 7.2 Client data flow

```mermaid
flowchart TB
  ui["Screens<br/>useLiveQuery"] --> cmd["Feature actions<br/>build event, check with core"]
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

| Part | Rule |
|---|---|
| Screens | Render the folded state. Read it with `useLiveQuery`. Never write the local store directly. |
| Feature actions | Build an event with its envelope. Check schema and invariants with `core`. Write the outbox only, in one IndexedDB transaction. |
| Fold | Folds the confirmed log by `seq`, then the outbox in local order. `loadConfirmedState` keeps up to 4 groups in memory and folds only newer events. |
| Sync engine | Pushes the outbox in order. Pulls after the cursor. Listens to the stream. Kicks uploads. |

### 7.3 Local store (IndexedDB, schema version 6)

| Store | Role |
|---|---|
| `groups` | Group row: token, grant, cursor seq, selected member, rotation pair, demo reset facts (D36) |
| `meta` | Device id, active group id, settings, pending link token |
| `events` | Confirmed log, indexed by `[group_id+seq]` and `[group_id+entity_id]` |
| `outbox` | Pending, sending, confirmed, and rejected events |
| `attachments`, `blobs` | File metadata and local files with upload state, indexed by `group_id` |
| `fx_rates` | Cached provider rates, shared by all groups |
| `conflicts` | Conflict notices, with a `seen` flag for this device |

Stores, indexes and version steps are declared as data in `db/store.ts`. There are no projection stores. Version 5 dropped the six stores that version 1 declared. See [03 Data model](03-data-model.md) section 6.

### 7.4 Sync engine

| Part | Rule |
|---|---|
| State | One `GroupSync` per group (`sync/engine.ts`). Its phase is `idle`, `running`, `retrying`, `held` (link or PIN) or `deleted`; only `enter()` changes it, and every run ends in one `settle` step. The pill's status is derived from the phase. |
| Lock | One engine per group across tabs. Web Locks, or an IndexedDB lease. |
| Pull | One transaction stores a gapless page and the cursor. |
| Stream | `fetch` reader of SSE. Falls back to a 60 s pull timer. |
| Backoff | Exponential, 1 s up to 5 minutes, with jitter |
| Stops | The engine stops on 401, 403 `pin_required`, and 410. A 410 removes the group data. |
| Conflicts | Found on the device after each pull (`sync/conflict-analysis.ts`). Section 8.4. |

### 7.5 Routing, service worker, conventions

| Topic | Rule |
|---|---|
| Router | Our own small router (`app/router.tsx`, History API, react-router names). Table in `app/routes.tsx`: entry routes, group routes, not found. |
| Guard | `RequireMember` reads the session. No group goes to `/`. No member goes to `/who`. A deleted group goes to `/deleted`. |
| Service worker | `vite-plugin-pwa`. Precache of `js`, `css`, `html`, `svg`, `png`, `woff2`, and the manifest. |
| Update | `registerType: prompt`. `skipWaiting` and `clientsClaim` are off. The member taps update. |
| No API cache | `/v1/` is denied in the navigate fallback. The service worker never answers `/v1` and never sees the token. Fetches use `cache: 'no-store'`. |
| Only runtime cache | The device reader files: same origin, paths under `/ocr/ppocrv4-en-1-ort1.31.1/` and `/ocr/7.0.0/`, `CacheFirst`, one cache for each (section 13.1) |
| Photos | Kept in the IndexedDB `blobs` store, not by the service worker |
| Code splitting | `lazyScreen` (`app/lazy.tsx`) loads rare screens: activity, members, presets, categories, recurring, settings, summaries, pay, unlock, export and print, JSON import, Splitwise import, scan, receipt assign. |
| First load | Home, balances, and the expense screens. `@balance/core` is marked free of side effects. |
| Offline chunks | Every chunk is precached. A chunk that fails shows a retry (`LazyBoundary`). |
| New screens | Use `lazyScreen` unless first-load. Import by file, not through `screens/index.tsx`. |
| Strings | All text from `i18n`. New strings go in a new `en.<area>.ts`. |
| Styles | Plain CSS with tokens (D42). No inline `style` attributes. The CSP is strict. `test/tokens-contrast.test.ts` checks the contrast of the colour pairs in both themes. |
| Fonts | Maple Mono v7.9 (upright 300, 400, 500, 700; italic 400, 500), the only family (D58, D59), as woff2 subsets in `src/assets/fonts`, with its licence and `subset.sh`, which makes them again. `maple-features.txt` lists the features frozen into Maple Mono (D48). The CSS family name is `Maple Mono`. |
| Requests | No third-party request. `tools/ci` audits the built app. |

### 7.6 Secrets on the device

| Secret | Where it lives |
|---|---|
| Group token | `groups.token`. Arrives in the URL fragment, which is then removed. |
| PIN grant | `groups.grant`. Sent as `X-Pin-Grant`. |
| Pending token and grant | `meta` keys while joining. Cleared after save. |
| Rotation in flight | `groups.next_token`, `next_grant`, `next_call_until` (section 11.2) |
| Device id | `meta` key `device_id` |
| Member selection | `groups.selected_member_id`. Author of new events. Not a login. |

"Leave group on this device" deletes everything of that group: row, log, outbox, conflicts, attachments, files, and lock row.

## 8. Sync and conflict handling

### 8.1 Join a group

| Step | Action |
|---|---|
| 1 | The member opens the link. The service worker serves the app shell from cache or network. |
| 2 | The app reads the token, removes the fragment, and saves the token. It makes a device id if missing. |
| 3 | The app pulls pages after its cursor until `has_more` is false. Each page and the cursor commit together. |
| 4 | The app folds the log and asks "Who are you". A new person adds `member.added` to the outbox. |
| 5 | The app saves the selected member and opens the live stream. |

### 8.2 Push and pull, offline first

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

Online, the same push returns `inserted` at once. The commit sends `NOTIFY`, and other devices pull after the stream notice.

### 8.3 Outbox event lifecycle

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

| State | Fold shows the event | Badge |
|---|---|---|
| Pending, Sending, Blocked | Yes | Offline or syncing |
| Rejected | No | Error with reason |
| Held | Yes | Link not valid, or PIN needed |
| Confirmed | Yes, from the log | None |

A conflict is not a rejection. The server accepts the event and sets the conflict flag. Server answers and client actions are in section 5.7.

### 8.4 Conflicts (D07)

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

| Rule | Value |
|---|---|
| Last writer | The higher server `seq`. Client clocks are never used. |
| Unit | The whole entity. Events carry the full state. No field merge. |
| Who gets a notice | Only devices that made one of the two changes ([05 User flows](05-user-flows.md)) |
| Decided on | The device, after each pull. The server only sets the flag. |
| Rate confirmation | Never conflicts. A stale confirmation is refused, dropped without a notice, and planned again (D13). |

### 8.5 Rollback (D05)

| Step | Action |
|---|---|
| 1 | The member opens the activity log of an entity and picks a version, event X. |
| 2 | `core` replays the entity up to X (`planRollback`). |
| 3 | The device pushes `entity.rolled_back` with target X and its base version. |
| 4 | The server checks that X belongs to the entity and the group, then stores the restored state as a new version. |
| 5 | No event is deleted. A rollback can be rolled back. |

### 8.6 Live update stream (D08)

The stream tells a device that the group head moved. It never carries event data. The pull route stays the one place that returns data.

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

| Server rule | Value |
|---|---|
| Client | `fetch` with a stream reader. `EventSource` cannot send headers. |
| First blocks | `retry: <ms>`, then `event: ready` with `heartbeat_seconds`, then `event: head` with `{"seq": n}` |
| Later blocks | `event: head` when the head moves. A comment line at each heartbeat. |
| Resume | Each new stream starts with the current head. The device compares it with its cursor. |
| Notice | The append path calls `pg_notify` on channel `balance_group_head` inside its transaction. Payload `<group id>:<seq>`. |
| Listener | One shared `LISTEN` connection per API process. Never one per stream. |
| Listener down | Every `pollSeconds` the API reads head, token hash, PIN hash, delete mark, and newest grant of open groups. |
| Memory | A slow reader is closed after 16 queued blocks. Shared timers run only while a stream is open. |
| Request timeout | Node `requestTimeout` covers only receiving the request. It does not end a stream. A test proves this. |
| Shutdown | `streamHub.close()` ends streams first. Devices reconnect. |

| Recheck trigger | Effect |
|---|---|
| A notice for the group | Sent by appends, link rotation, PIN set, change, removal, unlock, and purge |
| Every `recheckSeconds` | All open groups, one at a time |
| A new stream | Its own group once, to close the gap after auth |
| Token changed, grant gone, group gone or marked deleted | The stream closes |
| Database error during a check | The streams of that group close (fail closed) |
| `maxLifetimeSeconds` passed | The stream closes. The device reopens with full auth. |

| `stream` key in `limits.json` | Default | Over it |
|---|---|---|
| `maxPerGroup` | 50 | 429 with `Retry-After` of `busyRetrySeconds` (30) |
| `maxPerIp` | 20 | 429 |
| `maxPerIpPerGroup` | 4 | 429. One link holder alone cannot fill a group. |
| `maxPerInstance` | 2000 per API process | 429 |
| `openPerIp` | 60 opens in 60 s | 429. Own bucket, never the pull budget. |
| `heartbeatSeconds`, `recheckSeconds`, `pollSeconds`, `retrySeconds` | 25, 30, 2, 3 | |
| `maxLifetimeSeconds` | 3600 | |

A full stream cap never stops sync. The device pulls on its timer instead (F3).

| Client rule | Value |
|---|---|
| When open | The engine runs, the tab is visible, the device is online, and access works |
| Head above the cursor | One pull. Notices in a burst fold into one pull. |
| Stream ends or breaks | Pull every 60 s while visible. Reopen after the retry hint, or with backoff. |
| Stream ends after it opened | One pull at once. It finds a 401 or 403 if access changed. |
| 401 or 403 on open | One pull, which shows Held or asks for the PIN |
| 429 on open | Wait for `Retry-After`. No pull. |
| No block for two heartbeats plus 10 s | Drop the stream and open a new one |

## 9. Attachments (D19)

The device uploads the file first. Only then does it push `attachment.added`. It resizes a photo to 1600 px WebP, and the re-encode drops EXIF.

| Queue rule | Detail |
|---|---|
| Order | Upload first, then the event. A reader of the event can always download the file. |
| Orphans | A file with no event after 24 hours is an orphan. The worker deletes its ledger row and object. The long grace time lets an offline device push late. |
| Offline | `runUploadQueue` makes no attempt and sets no timer. A photo never reads `uploading` while offline. |
| Start | `kickUploads` runs when the engine starts for a group, after a photo is picked, after a scan save, and after each pull. A photo left `uploading` by a closed tab goes back to `queued`. |
| One at a time | The web client uploads one file at a time per group (cross-tab lock). |
| File missing on push | The push gets `invalid` `ATTACHMENT_MISSING` (422, others `aborted`). The queue removes that outbox row, uploads the file again, and adds the same event again. |
| No file on the device | The photo fails as `missing_file`. |
| Local cache | `blobs` keeps at most 32 MiB of uploaded files. Least recently viewed files go first. Unsent files are never removed. |
| Removal | `attachment.removed` sets `removed_at` on the ledger row. From then on `GET` answers 404, like an unknown id. The object is kept for 30 days (`REMOVED_ATTACHMENT_RETENTION_SECONDS`), so a rollback in that time brings the photo back and `GET` serves it again. After 30 days the worker deletes the row and the object, which frees the quota. A later rollback brings the attachment back without its file: the app shows "Not available". |

**Upload checks, in order.** Each refusal stores nothing.

| Step | Rule | Answer |
|---|---|---|
| Auth | Token, and the grant when a PIN is set. The path group is the token group. | 401, 403 `pin_required` |
| Rate | Own buckets `uploadPerIp`, `uploadPerGroup`. Photos cannot lock out sync (F3). | 429 |
| Attachment id | Lower-case UUIDv7 | 400 |
| Type | `Content-Type` is `image/webp` or `image/jpeg` | 415 `unsupported_media_type` |
| Hash header | `X-Attachment-Sha256` is 64 lower-case hex digits | 400 |
| Body slot | One slot of the process (`upload.maxInFlight`) and of the IP (`upload.maxInFlightPerIp`). No free slot: no byte is read. | 429 `rate_limited` with `Retry-After` |
| Size | At most 2 MiB (`MAX_ATTACHMENT_BYTES`), counted while the body streams. `Content-Length` is a hint only. | 413 `attachment_too_large` |
| Deadline | The whole body within `upload.bodyDeadlineSeconds` | 408 `attachment_timeout` |
| Magic bytes | Match the declared type | 422 `attachment_invalid` |
| Hash | Computed SHA-256 equals the header | 422 `attachment_hash_mismatch` |
| Metadata | Allowlist scan. EXIF, XMP, ICC, comments, thumbnails, other chunks, trailing bytes are refused. | 422 `attachment_has_metadata` |
| Structure | The file is whole. The shorter side at most 1600, the longer at most 12,000, at most 10.24 MP (`attachmentSizeFits`). | 422 `attachment_invalid`, `attachment_dimensions` |
| Recheck | Under the group row lock, the token and grant still open the group | 401, 403 |
| Same id | Same hash: 200, a missing object is put again. Other hash: the first file stays. | 200, 409 `attachment_conflict` |
| Quota | Group file count and bytes. Instance attachment bytes. | 413 `quota_exceeded`, `instance_full` |
| Store | Put the object. On failure the ledger row is deleted. If the row vanished meanwhile, the object is deleted. | 503 `storage_unavailable`, 401 |

| Storage rule | Detail |
|---|---|
| Object key | `<groupId>/<attachmentId>`. Both are validated UUIDs. Every adapter refuses any other character than letters, digits, `_`, `-`, `/`. |
| Port | `put`, `get` (stream), `head`, `delete`, `deleteByPrefix` |
| S3 adapter | MinIO or any S3. SigV4 signed by the API itself with `node:crypto` and `fetch`. The 30 s `get` timer stops at the response headers. |
| Other adapters | Filesystem (single box) and memory (tests, development) |
| Ledger | `attachment_objects`, written before the object. Two uploads of one id never both write. |
| Lock | The object store is never called while the group row is locked. |

**Download.** `GET` streams the object. The group comes from the token. Headers: stored `Content-Type`, `nosniff`, `Content-Disposition: inline; filename="attachment.webp"`, `Cache-Control: no-store`, `Content-Security-Policy: default-src 'none'; sandbox`.
The app fetches with headers and `cache: 'no-store'`, then shows a blob URL. No HTTP cache keeps the photo, since "Leave group" could not clear it.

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
  Removed --> Linked : rollback within 30 days
  Removed --> Purged : 30 days after removal, or group deleted
  Failed --> [*]
  Purged --> [*]
```

**Receipt pictures.** A scanned receipt can keep its processed strips as photos of the expense (13.5). They use this same pipeline, except that a joined picture is fitted to the taller picture limits (at most 1600 px on its shorter side, 12,000 px long, 10.24 MP) instead of 1600 px a side. The metadata strip, the queue, the checks, and the limits all apply. The item split records which attachments are receipt strips, in order, in `receipt_pictures`. It holds attachment IDs, not files. A strip that is not uploaded yet, was refused, or was removed simply shows no peek. Nothing else changes for the attachment.

Attachment limits are in section 12.4.

## 10. Group delete and retention (D27, O3)

A member deletes a group for everyone. The worker deletes a group with no member activity for 24 months, after a warning. Both use one purge order.

| Purge step | What happens | After a crash here |
|---|---|---|
| 1 | Under the row lock: `deleted_at = now()`, tombstone row, notice | Every route answers 410. The worker finishes steps 2 to 5. |
| 2 | Delete every object under `<groupId>/` | Same |
| 3 | Delete every row of the group, in one transaction. The group row stays marked. | Same |
| 4 | Delete the prefix again, for an upload reserved before step 1 | Same |
| 5 | Delete the group row. Only the tombstone is left. | Done |

| Member delete rule | Value |
|---|---|
| Auth | Token, and the grant when a PIN is set. Checked again under the row lock. |
| Confirmation | `confirm_name` must match the group name, folding spaces and case (`groupNameConfirms`). Else 422 `confirmation_mismatch`. |
| Rate limit | `groupDeletePerGroup` 5 an hour, `groupDeletePerIp` 10 an hour |
| Store failure in steps 2 to 5 | Still 200. The group is marked, so it is gone. The worker finishes. |
| Scan jobs | Dropped at once (`dropGroup`, section 13) |
| Export | The dialog links to export first and counts unsent changes. |

The tombstone `deleted_groups` keeps two SHA-256 hashes: the group id and the last token. No date and no content.

| Request after the delete | Answer |
|---|---|
| Any group route with the last token | 410 `group_deleted`. Not a failed auth. |
| An older or wrong token | 401 |
| `POST /groups` with the deleted id or last token | 409 `group_exists`. It does not reveal the delete. |
| `POST /groups/{id}/link` to the last token of a deleted group | 409 `token_in_use` |
| Wrong token from an IP over its failed-auth budget | 429 before the tombstone is read |

On 410 the device runs "Leave group on this device" for that group and shows "This group was deleted". Other groups stay. For the public demo group (D36) the device wipes at once, unsent changes too, and shows "The demo was reset".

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
| "Keep group" (`POST /groups/{id}/keep`) in the warning period | Recurring posts by the worker, rejected or duplicate pushes |

| Retention rule | Value |
|---|---|
| Clock | Database `now()` only |
| Planned date | Later of `last_activity_at + inactiveMonths` and `retention_warned_at + warningDays`, UTC. `GET /groups/{id}` returns it as `deletion_planned_on`, else null. |
| Banner | "This group will be deleted on DATE unless someone adds an entry", with a "Keep group" button |
| Never on one reading | The first tick that sees an idle group only warns. Delete needs a warning at least `warningDays` old. |
| Clock check | Database and worker clocks differ by more than `maxClockSkewSeconds`: skip the tick. A future warning time is cleared. |
| Due share | At least 5 groups and more than `maxDueSharePercent` (10) percent due at once: delete none, log `due_share`. 100 turns it off. |
| Cap | `maxDeletesPerTick` (20), unfinished purges first |

`retention` defaults: `inactiveMonths` 24 (least 3), `warningDays` 30 (7 to 365), `maxClockSkewSeconds` 300.

Demo groups (D36) are outside the retention rule. Their own reset replaces them (section 5.9).

## 11. Security and threat model

### 11.1 Group token placement (D01)

The token sits in the URL fragment: `https://host/g#t=<token>&g=<groupId>`.

| Option | In request line | In Referer | In proxy logs | Result |
|---|---|---|---|---|
| Path `/g/<token>` | Yes | Possible | Yes | Rejected |
| Query `?t=<token>` | Yes | Possible | Yes | Rejected |
| Fragment `#t=<token>` | No | No | No | Selected |

| Step | Action |
|---|---|
| 1 | The browser loads `/g`. The fragment stays on the device. |
| 2 | The app reads the token and stores it in IndexedDB. |
| 3 | `history.replaceState` removes the fragment from browser history. |
| 4 | Each API call sends `Authorization: Bearer <token>`. |
| 5 | The API looks the group up by SHA-256 of the token. A 128-bit random token needs no slow hash. |
| 6 | "Share link" rebuilds the full link from IndexedDB. |

### 11.2 Group PIN and link rotation (D03, D26)

| Secret | Made by | On the device | On the server | Sent as |
|---|---|---|---|---|
| Group token | Device, 128 bits | `groups.token` | SHA-256 in `groups.token_hash` | `Authorization: Bearer` |
| Group PIN | Member, 6 to 12 digits | Never stored | scrypt with salt in `groups.pin_hash`, off the main thread | JSON body of PIN calls only |
| PIN grant | Device, 128 bits | `groups.grant` | SHA-256 in `pin_grants`. The device id is information only. | `X-Pin-Grant` |
| Account session (D52) | Device, 128 bits | `meta.account_session` | SHA-256 in `account_sessions` | `X-Account-Session` |
| Recovery code (D52) | Device, 125 bits | Shown once, never stored | SHA-256 in `accounts.recovery_hash` | JSON body of create and recover |
| Pairing code, claim code (D52) | Device, 128 bits | In a link fragment until used | SHA-256, 5 minutes or 7 days, one use | JSON body |
| Device code (D52) | New device, 128 bits | Shown as a QR code and a link fragment | SHA-256 in `account_device_codes`, 5 minutes, one use | JSON body |
| Device secret (D52) | New device, 128 bits | Memory of the new device only | SHA-256 in `account_device_codes` | JSON body of claim only |

| Event | Effect |
|---|---|
| PIN set or changed | Every grant is revoked. The changing device keeps a new grant. |
| PIN removed | Every grant is revoked. The token alone opens the group. |
| Link rotated | Token hash replaced in one transaction. The old token gets 401 at once. Every grant is revoked. The rotating device keeps a new grant. Group PIN budgets refill. Scan jobs of the group drop. |
| Right PIN on unlock | Adds the grant of the request. Never replaces another grant. At `maxPinGrantsPerGroup` (500) the oldest goes. |
| Any PIN check | One token from the PIN check budget of the IP and the group. Never given back. |
| Wrong PIN | Also one token from the wrong-PIN budget. A right PIN gives it back. |
| Push in flight during a change | Rechecked under the row lock. It gets 401 or `pin_required` and stores nothing. |

| PIN request limit, in order | Over it |
|---|---|
| 1. `pushPerIp`, `pushPerGroup`. For `unlock` the group part is its own unlock bucket. | 429 |
| 2. A hash slot: `pinHashSlots.running` (2) at once, `pinHashSlots.queued` (16) waiting | 429 at once, no budget used |
| 3. `pinCheckPerIp`, `pinCheckPerGroup`: every request that runs scrypt | 429 |
| 4. `pinAttemptPerIp`, `pinAttemptPerGroup`: wrong PINs | 429 |

The unlock bucket is not the push bucket. A stranger with the link cannot stop member sync (F3).
The four PIN budgets fail closed. At `maxTrackedKeys` in use, a new key gets 429.

**Lost answers.** The device makes the new token or grant before the call. It saves them as `next_token` or `next_grant`, with `next_call_until` (60 s).
On the next 401 or 403 the device tries the saved pair, and keeps it when accepted. A refusal drops the pair only in two cases.

| Case | Why it is safe |
|---|---|
| The check was sent after the server answered the call | The change has committed or never will. |
| The check was sent after `next_call_until` | The call cannot still run. |

A rotation retry with the new token as Bearer is a no-op success.


### 11.3 Headers and content security policy

| Where | Headers |
|---|---|
| Every API answer | `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store` unless the route sets one |
| Attachment download | Section 9 |
| Static app (Caddy) | `config/security-headers.caddy`: CSP, Referrer-Policy, HSTS, nosniff |
| CORS | Same origin only. Allowed headers: `Authorization`, `Content-Type`, `X-Device-Id`, `X-Pin-Grant`, `X-Account-Session`. |

The CSP is set once in `config/security-headers.caddy`. The e2e harness reads the same file.

```text
default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'
```

`'wasm-unsafe-eval'` lets the receipt reader compile WebAssembly. It does not allow `eval()` or `new Function()`.
`apps/web/test/csp.test.ts` asserts the exact text. A privacy guard allows only `'self'`, `'none'`, `data:`, `blob:`, and `'wasm-unsafe-eval'`.

### 11.4 Threats and controls

| Threat | Control |
|---|---|
| Group link leak (chat forward, screenshot) | PIN option (D03). Immutable log and rollback undo damage (D05). Activity log shows device ids. Link rotation (D26). |
| Token leak by URL path, query, or Referer | Token only in the fragment. `no-referrer`. Fragment removed after load. API reads the header only. Logs redact `Authorization`. |
| Token brute force | 128-bit random token. Failed-auth budget per IP. Same 401 for every failure. |
| PIN brute force and hash load | Only a token holder can try. Wrong-PIN and PIN check budgets per group and IP, hash slots, fail closed (11.2). A device with a grant never needs them. Constant-time compares. |
| Upload abuse | Streamed size cap, magic bytes, SHA-256, metadata allowlist, size limit, group quota, instance cap (D25), own buckets, body slots, deadline, recheck after the body. Keys from two UUIDs. |
| XSS by names, titles, notes | React escaping only. No `dangerouslySetInnerHTML`. Strict CSP, no inline script. Zod length limits. Control characters removed. |
| CSV formula injection in export | Text cells that start with `=`, `+`, `-`, `@`, tab, or carriage return get a leading apostrophe. App-formatted amounts stay plain. |
| Scan cost or capacity abuse | Group quota, IP budget, active job caps, fair queue, photo budgets per IP key and per group, body slots, image limits, bounded queue, timeout (section 13) |
| Cost abuse of the hosted scan | Every photo is billed. Photo budgets per IP key and per group (`apiImagesPerIp`, `apiImagesPerGroup`), counted per photo before the job is queued. The group quota, IP budget, active job caps, queue, and photo caps still apply. One retry at most. A fixed output token cap. Off by default. |
| Leak of the hosted scan key | Read from `config/api.env` only. Sent in one header to a fixed address. The address changes only with `API_ENV=development`. Redirects refused. Never logged, never in an error, a job answer, or a status answer. Errors hold a reason code and a fixed detail word, never a provider body. |
| Receipt photos sent to a third party | Only with `SCAN_PROVIDER=anthropic`, set by the operator. Each scan is started by a member with "External LLM". The on-device reader stays the default. Photos are not stored by the server ([06 Privacy](06-privacy.md)). |
| Prompt injection by a receipt | Rules in the system message, images alone in the user message, strict schema, integer money, cleaned text, user review. The hosted answer is checked the same way: it is untrusted. No redirect, size cap, operator-only URL (no SSRF). |
| Scan image kept | Image and draft in process memory only, dropped early (section 13) |
| Malicious member edits history | Events are immutable. Rollback restores any version. |
| Quota exhaustion and DoS | Budgets per group and IP for every route class, body limits, page limit 500, stream caps, import and receipt work budgets, bounded rate lookups (section 12) |
| Open stream after a new link or PIN | Recheck on every notice and every `recheckSeconds`. Rotation and PIN changes notify. |
| Data leak through the stream | Head seq only. Data comes by pull, behind the same auth. |
| Payment deep link tampering | Fixed templates per provider. Handles validated by pattern. |
| Group delete by a stranger or by mistake | Token holder with grant, checked under the lock. Typed name. Own budget. Export offered first. |
| Deleted data still readable | Delete mark from step 1 gives 410 everywhere. Fixed purge order, finished after a crash. |
| Lost or stolen device | "Leave group on this device" clears that group. Another member can rotate the link. |
| Server data exposure | Only token, PIN, and grant hashes stored. TLS everywhere. Data is not end-to-end encrypted (O4). The operator can read group data ([06 Privacy](06-privacy.md) section 7). |
| Third-party tracking | No third-party scripts or origins (D24). CI privacy guards (section 14). |

### 11.5 Logging and privacy

| Rule | Detail |
|---|---|
| Format | JSON lines with level and message |
| Errors | Class name and SQLSTATE only (`safeErrorLabel`) |
| Never logged | Token, PIN, grant, names, titles, amounts, ids, images, scan drafts |
| Proxy | Caddy keeps no access log. Client IPs stay out of files. |
| Dates | `devices` and `pin_grants` keep dates only, no times or user agents |

The full data inventory is in [06 Privacy](06-privacy.md).

## 12. Limits and budgets

### 12.1 Where limits live

| File | Holds | Read at |
|---|---|---|
| `packages/schema/src/limits.ts` | Shape limits and fixed caps | Compile time, every package |
| `config/limits.json` | Operator limits: `rate`, `quota`, `sync`, `stream`, `upload`, `retention`, `scan`, `rateFetch` | API and worker start |
| `config/*.env` | Ports, URLs, secrets, job switches | Process start |

Both kinds apply. A request must pass the schema limit and the quota. The stricter one refuses it.
The JSON file cannot raise a schema limit. Members per group is 200 in both.

Budgets are token buckets in memory. They reset on restart. The client IP comes from `TRUSTED_PROXY_HOPS`.

| IP key | Used by |
|---|---|
| IPv4 address, or IPv6 `/64` | Rate budgets, upload slots, stream open budget |
| IPv4 address, or IPv6 `/56` | Stream caps, all scan budgets. A home line often gets a `/56`. |

### 12.2 Schema limits (`limits.ts`)

| Constant | Value |
|---|---|
| `MAX_PUSH_EVENTS` | 200 events per push |
| `MAX_PULL_LIMIT` | 500 events per page |
| `MAX_MEMBERS_PER_GROUP`, `MAX_INITIAL_MEMBERS` | 200, 50 |
| `MIN_PIN_LENGTH`, `MAX_PIN_LENGTH` | 6, 12 |
| `MAX_GROUP_NAME_LENGTH`, `MAX_MEMBER_NAME_LENGTH`, `MAX_TITLE_LENGTH`, `MAX_NOTE_LENGTH` | 100, 100, 200, 2000 |
| `MAX_CATEGORY_NAME_LENGTH`, `MAX_CATEGORY_ICON_LENGTH` | 60, 32 |
| `MAX_CUSTOM_CATEGORIES` | 30 custom categories that are not archived, sub-categories included. The categories screen stops there, and the server refuses a 31st with `CATEGORY_LIMIT`. The fold does not check it. |
| `MAX_RECEIPT_ITEMS`, `MAX_RECEIPT_ASSIGNEE_ENTRIES` | 200 lines, 2,000 member entries (`RECEIPT_TOO_LARGE`) |
| `MAX_ITEM_ASSIGNMENTS_PER_EVENT` | 400 |
| `MAX_RECURRING_CATCH_UP` | 400 runs per bill per tick |
| `MAX_ATTACHMENTS_PER_OWNER` | 5 photos per expense or settlement. The web picker uses the same constant. |
| `MAX_ATTACHMENT_BYTES` | 2 MiB |
| `MAX_IMPORT_FILE_BYTES`, `MAX_IMPORT_ROWS` | 5 MiB, 10,000 rows |
| `MAX_IMPORT_BATCH_EVENTS` | 10,200 (rows plus members) |
| `PAYLOAD_STORAGE_RATIO`, `EVENT_ROW_OVERHEAD_BYTES` | 4/3 and 400 bytes: the counted size of an event |
| `RATE_FINAL_SEARCH_DAYS` | 14 days to find a final rate |

### 12.3 Request budgets (`rate`)

| Key | Default | Note |
|---|---|---|
| `groupCreate`, `groupCreateGlobal` | 10 an hour per IP, 600 an hour per instance | |
| `authFailure` | 20 in 15 minutes per IP | Charged only on failure |
| `pushPerGroup`, `pushPerIp` | 120, 240 a minute | The IP budget is used first |
| `pullPerGroup`, `pullPerIp` | 600, 1200 a minute | Downloads and scan polls use pull, in their own group bucket |
| `pinAttemptPerGroup`, `pinAttemptPerIp` | 10, 20 in 15 minutes | Wrong PINs |
| `pinCheckPerGroup`, `pinCheckPerIp` | 60, 30 in 15 minutes | Every scrypt run |
| `uploadPerGroup`, `uploadPerIp` | 30, 60 a minute | |
| `ratesPerIp` | 60 a minute | `/rates`, `/scan/status` |
| `groupDeletePerGroup`, `groupDeletePerIp` | 5, 10 an hour | |
| `batchCommitEventsPerGroup`, `batchCommitEventsPerIp` | 20,400, 40,800 an hour | Cost per commit: staged events, or bytes / 4096, at most 10,200 |
| `receiptWorkPerGroup`, `receiptWorkPerIp` | 40,000 a minute | Cost: receipt entries, at least 1 |
| `maxTrackedKeys` | 10,000 per budget | Bounds memory |

### 12.4 Storage quota (`quota`) and sync

| Key | Default | Over it |
|---|---|---|
| `maxEventsPerGroup` | 100,000 | 413 `quota_exceeded` |
| `maxMembersPerGroup` | 200 | Invalid event |
| `maxPushBatchBytes` | 1 MiB counted | 413 `batch_too_large` |
| `maxGroupStorageBytes` | 100 MiB counted event bytes | 413 `quota_exceeded` |
| `maxInstanceGroups` | 100,000 | 413 `instance_full` for a new group |
| `maxInstanceStorageBytes` | 10 GiB event bytes, approximate | 413 `instance_full` for a push. Uploads still work. |
| `maxInstanceAttachmentBytes` | 10 GiB file bytes, approximate | 413 `instance_full` for a new upload. Pushes still work. |
| `maxAttachmentsPerGroup` | 500 files | 413 `quota_exceeded` |
| `maxAttachmentBytesPerGroup` | 50 MiB | 413 `quota_exceeded` |
| `maxPinGrantsPerGroup` | 500 | Oldest grant dropped |
| `maxOpenBatchesPerGroup` | 2 (most 20) | `BATCH_OPEN_LIMIT` |
| `openBatchMaxAgeDays` | 7 | Older open batches stop counting |
| `maxBatchBytes` | 32 MiB | `BATCH_SIZE_LIMIT` |
| `sync.maxClientClockAheadSeconds` | 86400 | Stored as sent, result says `clock_ahead` |
| `sync.maxRateLookupsPerPush` | 50 (most 200) | 413 `batch_too_large` |

Set both instance byte caps below the disk size together.

| `upload` key | Default | Meaning |
|---|---|---|
| `maxInFlight` | 8 | Bodies read at once per API process (about 16 MiB) |
| `maxInFlightPerIp` | 2 | Bodies at once per client IP |
| `bodyDeadlineSeconds` | 20 | Then 408 |
| `busyRetrySeconds` | 3 | `Retry-After` of a full slot |

Other sections: `stream` in 8.6, `retention` in 10, `scan` in 13.2, `rateFetch` in 6.3, `demo` in 5.9.

## 13. Receipt scan (F14)

Two readers make the same draft, so Scanned receipt, the form step, and Assign items are the same for both. The on-device reader is the default (D33). The server scan is optional (D20).

### 13.1 On-device reader (D33)

The device reads the photo itself. No request carries the photo. English only. One reader ships: **PaddleOCR**, the PP-OCRv4 mobile text detector and English line recogniser. ONNX Runtime Web (WebAssembly) runs them in a module worker. The detector finds text boxes. The recogniser reads a strip cut from each box. The boxes of one printed row are joined into one line along the row's slope. There is no second reader (D35).

#### The reader interface

A reader is one module behind two interfaces in `features/scan/ocr/device.ts`:

| Part | Detail |
|---|---|
| `ReaderModule` | The module: `files(origin)` (its file set: cache name, and each file with its URL, size and SHA-256) and `createEngine(facts)`. `createEngine` gets the facts of the device (`DeviceFacts`: SIMD, cores, memory) and returns an engine, or null when the reader cannot run on this device. |
| `OcrEngine` | A started reader: `id`, `recognize(image, options)` that returns an `OcrPage`, `terminate()` and `alive`. It throws `OcrError` with a code: `load` and `memory` (cannot run here), `timeout`, `aborted`, `failed`. |
| Loading | `createDeviceReader` in `device.ts` is the one place that loads the reader, PaddleOCR (`paddleReader`), with a lazy `import()` so a page that never scans costs no bundle bytes. The screens and the scan runs use `deviceReader` from there, never a reader module. |

Everything after recognition depends only on `OcrPage`, so the parsers of core are the same for any reader. PaddleOCR goes through exactly this path (`paddle-engine.ts`). Adding a reader: [Developer guide](../docs/guide/developer-guide.md), "Adding a receipt reader".

The OCR page goes to the one receipt reader of core: `readReceiptLayout`, then `mergeReceiptPages` for photos or `stackReceiptPages` for pages, then `layoutScanDraft`. See [04 Algorithms](04-algorithms.md) section 3.10.

The pure parts of the PaddleOCR reader are in the receipt reader package, in `packages/receipt-reader/src/ocr/`. They are the detector post-processing, the strip cut, the CTC decoding and the row join. Spaces are put back from the gaps between characters. `readOcrBoxes` runs the two models through a small runtime interface. The app's worker and the eval harness use the same code.

#### The plan of a device, and the preparation

`paddleDetLimit` in `paddle-engine.ts` sets the plan once per page. It is pure and tested. The allowed settings and their measured numbers are in `paddle-constants.ts`.

| Device | Plan |
|---|---|
| WebAssembly SIMD, more than 4 GB (or memory not given) | One reading per photo, detector input 1600 px (2 money fixes on the test receipt) |
| WebAssembly SIMD, 4 GB or less (`PADDLE_LOW_MEMORY_GB`) | One reading, detector input 1280 px (3 money fixes) |
| No WebAssembly SIMD | No reading on the device |

There is no smaller plan. At 960 px the test receipt needed 8 money fixes, and a poor reading is worse than none. A device with 4 cores or fewer still uses PaddleOCR. It runs one thread anyway (see Threads below).

The reader starts from `prepareReceiptView` in the receipt reader package. It finds the paper, cuts it out, makes it straight and levels the rows. PaddleOCR gets one grey picture with no threshold. A threshold broke the print at the paper's left edge and on curled paper. This model was also trained on grey photos. A second reading that votes made the result worse, so there is none.

#### When the reader cannot run

There is no second reader. When the reader cannot run on the device, the scan says so and offers the other ways:

- no WebAssembly SIMD: `createEngine` gives null. The capture view says "The reader does not run on this device. You can enter the items by hand." Nothing is downloaded.
- the worker or the runtime does not load, or it runs out of memory (`OcrError` `load` or `memory`). The scan ends with `reader_unavailable`.

`reader_unavailable` shows "We could not read the receipt on this device" with "Enter the items by hand". It adds "Try the external LLM instead" when the operator turned the server reader on. It has no "Try again": the same device would fail the same way. A failed download, a timeout, a cancel or a photo with no text keep their own messages. E2e spec 29 checks both cases.

#### Files

| Part | Detail |
|---|---|
| Folder | `/ocr/ppocrv4-en-1-ort1.31.1/` |
| Files | `ort.wasm.bundle.min.mjs` (77 KB, ONNX Runtime with its loader inside), `ort-wasm-simd-threaded.wasm` (14.8 MB), `det.onnx` (2.4 MB), `rec-en.onnx` (3.9 MB) |
| First use | About 21 MB of files, about 10 MB on the wire: Caddy compresses the WebAssembly to about 3.8 MB with gzip. The model files go as they are; their weights barely pack. |
| From | `onnxruntime-web` 1.31.1 from npm. The models are in `apps/web/ocr-models/` (see below). |
| Licence | ONNX Runtime: MIT. Models: Apache-2.0. See `apps/web/ocr-models/NOTICE.md`. |
| Cache | `balance-ocr-ppocrv4-en-1-ort1.31.1`. A download removes the caches of other reader versions (`pruneReaderCaches`). |

The dictionary of the English recogniser is not a file. It is `EN_CHARSET` in core: 94 printable ASCII characters and two space classes.

The models come from the npm package `paddle-ocr-onnx-models` 0.2.0 (`ch_PP-OCRv4_det_infer.onnx`, `en_PP-OCRv4_rec.onnx`). `tests/eval/scripts/quantise-models.py` stores their weights as float16, with a cast back to float32 in front of each use. They compute in float32 and read the same as the originals, at half the bytes. Dynamic int8 copies were tried and lost most lines, so they are not shipped. The script needs Python. The build does not: it reads the files from the repository.

| Part | Detail |
|---|---|
| Origin | All from the app origin. No CDN. The worker reads the WebAssembly bytes itself and hands them to ONNX Runtime (`env.wasm.wasmBinary`), so the runtime makes no fetch. Its WebAssembly path is set to the app origin too. ONNX Runtime 1.31.1 has no CDN default; the built output scan in `tools/ci` names its one link text (a console warning) by file. |
| Build | `apps/web/ocr-assets.ts` copies the files of each reader in `READER_SOURCES` into the build and serves them in `vite dev`. The build stops if a package version is not the pinned one (`PADDLE_RUNTIME_VERSION`) or a file misses its pinned SHA-256 (`PADDLE_FILES`). |
| Load | Lazy. Not in the main bundle or the precache (`globIgnores: ['ocr/**']`). The first scan downloads the files of the reader in use into its Cache Storage with progress, and the capture screen says "Getting the reader ready, about N MB, once" with the real size of those files. |
| Integrity | `downloadFileSet` hashes each file and throws `integrity` before `cache.put`. The PaddleOCR worker checks each file's hash again before it uses the bytes. |
| Offline | A `CacheFirst` route for each version folder. Later scans work offline. |
| Worker | A module worker of the app origin (`paddle.worker.ts`, 10 KB). One runtime and one pair of model sessions are made at the first photo and kept for the next ones. Each photo's pixels and tensors are released when its reading ends. It ends after 30 s idle, on cancel, on a 2 minute timeout per photo, and when the screen closes. |
| CSP | Nothing new. `'wasm-unsafe-eval'` lets it compile WebAssembly; `worker-src 'self'` covers the worker. |
| Threads | Up to 4 (`paddleThreads`). WebAssembly threads need cross-origin isolation: `config/security-headers.caddy` sends `Cross-Origin-Embedder-Policy: require-corp` next to `Cross-Origin-Opener-Policy: same-origin`. Without them (another server) the worker runs one thread. |
| Code | `features/scan/ocr/`: `device.ts` (the interfaces, the reader of the page and its state), `assets.ts` (download and cache), `run.ts`, and the PaddleOCR module: `paddle-constants.ts`, `paddle-engine.ts` (worker messages, files, engine), `paddle-worker-core.ts`, `paddle.worker.ts`. |

#### Limits

- Speed. On a 4 core cloud machine (December 2026) a reading of a 2016 x 1512 photo takes about 1.5 s with 4 threads and about 4.5 s with one. A phone core is often 1.5 to 3 times slower. No phone was measured.
- Memory. One reading peaks at a few hundred MB in the worker. Not measured on a phone.
- Accuracy was measured on one receipt from one shop (`tests/eval/results/ocr-bakeoff.md`). The reader still misses a line at the end of that receipt, on curled paper.
- A long, slanted, or pen-marked receipt still needs a check line by line. Scanned receipt flags what the checks doubt. It cannot see an error that every reading shares.

#### The prepared picture

A viewer can show the picture a reader read. `readPhoto`, `runStitch` and `runOnePhoto` take an optional `onPrepared` callback. It gets the PNG the engine read, its size, the steps and the engine. It also gets the paper outline on the photo. Nothing is made when no callback is given. The picture stays in memory unless the member keeps it with the expense (13.5). `prepareReceiptView` in core makes the same picture without reading it. It suits a photo before a scan. The server reader gets the upright, downscaled photo from `prepareImage`, not the prepared picture.

#### Several photos of one receipt

A long receipt takes several photos. They are joined as text, not as pictures ([04 Algorithms](04-algorithms.md) section 3.10). The photos stay on the device on this path.

| Part | Detail |
|---|---|
| Entry | One photo from the camera or the gallery runs the single photo path as before. Several photos from the gallery, or adding a photo in the Photos sheet of Scanned receipt, run the stitch. The guided camera of 13.3 hands its photos to the same entry. The cap is `SCAN_MAX_PHOTOS` (12) in `features/scan/constants.ts`. |
| Per photo | One photo at a time: `prepareImage`, RGBA pixels, `prepareReceiptView` (one picture), the reader, then `readReceiptLayout`. Progress still reads "Reading photo 3 of 7". The pixel buffers, the bitmap, and the canvas are released before the reader starts and in every exit. The page yields to the screen between steps. |
| Keep | Each photo keeps only its text lines and its layout page. A photo is read once. Adding a photo reads one photo. A cancel keeps what was read. |
| Bad photo | A photo that fails (no text, timeout) is reported with its number and skipped. A reader that cannot run on the device, or cannot be had, ends the run (`reader_unavailable`, `reader_offline`). |
| Join | `mergeReceiptPages` finds where the photos overlap and keeps each line once, then `layoutScanDraft`, then `reviewFromScan`. Receipts with and without item codes take the same path. |
| Scanned receipt | `ReviewState.merge` holds the photo count, the unreadable photos, and the merge messages as text. Scanned receipt shows "7 photos, 45 items" and each message under its cards (`MergeSummary.tsx`). The draft store keeps this text. It never keeps a photo. |
| Duplicates | A run of two or more lines that reads the same as an earlier run, line for line ([04 Algorithms](04-algorithms.md) section 3.14), gets the flag "Read twice?". The item sheet shows the item count and total now, without the copy, and on the receipt. "Remove the copy" removes the run in one tap; "Keep both" keeps it (`form.keptCopies`, kept across a reload). Nothing is removed without a tap. One line bought twice is not flagged. It works the same for gallery photos and the server reading: it looks only at the lines. Code: `features/scan/duplicates.ts`, `screens/scan/FlagPills.tsx` (`TwiceCard`). |
| Change | Add, retake, and remove in the Photos sheet run the join again. The new reading is laid over the form (`rebaseForm`), so the member's edits, the description, date, category, and payer stay. Cancel or a failure goes back to Scanned receipt as it was. |
| Server | The server reader takes up to `max_photos` of `/scan/status` in one job and returns one draft. That is up to 12 for the Claude API provider; another provider may take fewer. The capture view says how many. The photos are not merged on the device first. |
| Code | `features/scan/stitch/`: `photos.ts` (the list), `read-page.ts` (one photo), `run.ts` (the run and `assembleStitch`). `screens/scan/`: `PhotosPanel.tsx`, `MergeSummary.tsx`, `usePhotoThumbs.ts`. |

### 13.2 Server scan (D20, optional)

Off by default. `SCAN_PROVIDER` turns it on and picks the provider. One provider ships:

| Provider | On when | Where the photo goes | Photos in one job |
|---|---|---|---|
| Claude API (`anthropic`) | `SCAN_PROVIDER=anthropic` and `ANTHROPIC_API_KEY` in `config/api.env` | The Claude API of Anthropic at `api.anthropic.com`, over HTTPS. **It leaves the server.** | Up to 12 (`scan.maxPhotos`) |

A scan key with no `SCAN_PROVIDER` stops the start. So does a key of a provider that was not chosen. A setting is never ignored in silence. A member starts each server scan with "External LLM". The on-device reader stays the default. The public demo group (D36) never uses the server scan. Its route answers 403 `demo_refused` before any budget. The app offers only the on-device reader there. The scan is a job: the client polls, and the API holds no request open during inference.

```mermaid
flowchart TB
  post["POST /groups/id/scan<br/>raw image or photo parts"] --> auth["groupAuth, IP budget<br/>scan IP key"]
  auth --> early["admission:<br/>active jobs, photo budget,<br/>queue, group quota"]
  early -->|"refused"| r429["429 or 503<br/>no body read"]
  early --> slot["body slot, capped read,<br/>deadline"]
  slot --> img["magic bytes, no metadata,<br/>side and pixel limits"]
  img --> sub["submit: take quota,<br/>queue job, answer 202"]
  sub --> fq["fair queue<br/>one list per IP key"]
  fq --> run["provider: ScanReader.read<br/>rules in system message, images only"]
  run --> out["drop image, check draft<br/>with ScanJobResponse"]
  out --> job[("job table<br/>memory")]
  get["GET /groups/id/scan/jobId<br/>polled every 2 s"] --> job
  job -->|"first read of a finished job"| gone["job dropped"]
```

| Part | File | Rule |
|---|---|---|
| Status | `routes/scan.ts` | `GET /scan/status`: `{"enabled": false}` or `enabled`, `provider`, `max_photos`, `max_image_bytes`, `max_total_image_bytes`, `max_image_side`, `scans_per_group_per_day`. The app hides the scan button when off. |
| Job routes | `routes/scan.ts` | Not mounted when the scan is off, so they answer 404 |
| Upload checks | `scan/image.ts`, `http/capped-body.ts` | JPEG, PNG, or WebP by magic bytes. No metadata. Size counted while streaming. Body slots and a deadline. |
| Several photos | `routes/scan.ts` | `multipart/form-data`, parts named `photo` in order, top of the receipt first. Each part has its own type, checked against its magic bytes, and passes the checks of one photo. Bytes of all photos at most `maxTotalImageBytes`. Any other field, a text field, or no photo: 422 `scan_image_invalid`. More than `max_photos`: 422 `scan_too_many_photos`. A raw body is still one photo. |
| OCR lines | `routes/scan.ts`, `scan/anthropic.ts` | An optional last part named `ocr`: the JSON array of the device's OCR lines of the same photos (`ScanOcrLines`, 1 to 600 lines of at most 256 characters, at most 64,000 bytes). Anything else in it: 422 `scan_image_invalid`. The status says `reads_ocr: true`; the app sends the part only then. The lines go to the model as one text block of their JSON array after the photos, as untrusted as the photos. Each model item names the OCR line numbers it was printed on, and the job answer gives them as `item_lines`, so the app places the items with its own OCR boxes. The lines are dropped with the photos when the job ends. |
| Admission | `scan/service.ts` | Active jobs, one photo token for each photo, queue, and group quota are checked before the body is read. The photo budgets are charged in full, one token a photo, when the job is queued. |
| Fair queue | `scan/service.ts` | One list per IP key. `pump` takes the first job of the first key, then moves that key to the back. |
| Provider | `scan/provider.ts`, `scan/config.ts` | The service uses only `ScanReader.read(images, options, signal)` of the chosen provider (see below). |
| Hosted adapter | `scan/anthropic.ts` | `POST https://api.anthropic.com/v1/messages` with `fetch`, no SDK. Key in `x-api-key`. Photos as base64 image blocks, in order, and nothing else in the user message. Structured output with the schema of the model output, less the keywords the API does not take. Only text blocks are read. One retry on 429, 5xx, 529. A time limit for each try. No redirect. Answer read up to 256 KiB. |
| Hosted failures | `scan/anthropic.ts` | 401, 403, other 4xx: `runtime_error`. 429, 5xx, 529 after the retry, or a network error: `runtime_unavailable`. A try past its limit: `timeout`. `refusal`, an empty answer, or another stop reason: `bad_output`. `max_tokens`: `response_too_large`. The log adds a fixed detail word. No provider text is read or kept. |
| Prompt and schema | `scan/prompt.ts`, `packages/schema/src/scan.ts` | Rules in the system message. The user message holds only the image. Strict Zod check of the output. |
| Draft | `scan/output.ts` | Integer minor units via `parseDecimalMinor`. Cleaned text. Sum check gives warnings, never a failure. |
| Outliers | `scan/output.ts` | A line at least `SCAN_OUTLIER_FACTOR` (100) times the median of the others gets `item_amount_outlier`. The on-device reader does the same. |
| Answer check | `scan/service.ts` | The whole job answer is parsed with `ScanJobResponse` before it is stored. A failure is `bad_output`. |
| IP key | `scan/ip-key.ts` | IPv4 as is. IPv6 by its `/56`. |
| `dropGroup` | `scan/service.ts` | Group delete and link rotation drop every job of the group. A short marker refuses an upload still streaming, with the uniform 401. |

| Budget | Value | Answer when hit |
|---|---|---|
| Per group per day | `scan.perGroupPerDay` (20). A `runtime_unavailable` failure gives it back. | 429 `scan_quota_exceeded` with `Retry-After` |
| Per IP | `scan.perIp` (20 an hour) | 429 `rate_limited` |
| Photos per IP key and per group | `apiImagesPerIp` (60 an hour), `apiImagesPerGroup` (120 an hour). One token a photo. Each at least `maxPhotos`, checked at start. | 429 `rate_limited`, before the body |
| Active jobs | `maxActiveJobsPerIp` (1), `maxActiveJobsPerGroup` (2) | 429 `rate_limited`, before the body |
| Bodies at once | `maxInFlight` (4), `maxInFlightPerIp` (1). Retry after `busyRetrySeconds` (5). | 429 `rate_limited`, before the body |
| Body deadline | `bodyDeadlineSeconds` (20) | 408 `scan_image_timeout` |
| Queue | `SCAN_QUEUE_LENGTH` (8), `maxRetainedJobs` (200). Retry after `queueRetrySeconds` (15). | 503 `scan_busy` |
| Inferences at once | `SCAN_CONCURRENCY` (1) | Jobs wait |
| One scan | `SCAN_TIMEOUT_SECONDS` (90) | Job `failed`, reason `timeout` |
| Image | `maxImageBytes` 2 MiB a photo (most 3 MB), `maxImageSide` 4096 (most 8000 for the Claude API), `maxImagePixels` 8,000,000 | 413 `scan_image_too_large`, 422 `scan_image_dimensions` |
| Photos | `maxPhotos` 12, `maxTotalImageBytes` 12,000,000 (most 20,000,000). Caddy lets only the scan route take 21 MB. | 422 `scan_too_many_photos`, 413 `scan_image_too_large` |

| Memory rule | Detail |
|---|---|
| Image | Held while queued or running. Dropped when inference ends, whatever the result. With the Claude API provider a copy is sent to Anthropic. What Anthropic keeps is set by its terms, not by this app ([06 Privacy](06-privacy.md)). |
| Draft | Held until the first read of a finished job, or `jobTtlSeconds` (600) after creation |
| Not stored | No database row, object, or log line holds an image, draft, or model answer. Logs hold the reason code only. |
| Restart | Loses all jobs. The app shows a failed scan. |
| Several API processes | A job lives only in the process that took it. Run one API process, or route a client to one process. |

A receipt may carry text that tries to steer the model. The controls sit outside the model.
The user message holds only the images. The answer of any provider is untrusted. The service checks the draft with `ScanJobResponse`. The Claude API provider first parses the model text with the strict schema. Only the first JSON object of an answer is read.
Amounts are decimal text read digit by digit. Text loses control, bidi, and zero width characters, and is cut at 200 characters.
The answer is never run, fetched, or sent on. The member reviews the draft, and only the saved expense becomes an event.

The draft shape is `ScanDraft` in `packages/schema/src/scan.ts`: currency, items, tax, tip, discount, service, total, and warnings.
Warnings include `total_mismatch`, `total_missing`, `item_price_invalid`, `item_amount_outlier`, `currency_differs`, and `tax_included_unknown`.
The scan draft is not an event.

Prompt version 4 adds the photo rules. The photos are in order from the top, and they overlap. Each printed line is listed once. A line printed twice on the paper stays two items.

Tax data (prompt version 3, [04 Algorithms](04-algorithms.md) section 3.11):

| Part | Rule |
|---|---|
| Model output | Each item may have `tax_code`. A coupon is its own item with a negative price, right after its item. `tax_summary` holds rows `{code, rate, net, tax, gross}`. `item_count` and `savings` are as printed. |
| Draft items | `tax_code` (cleaned, 1 to 4 letters or digits) and `coupon_minor`. A negative line goes on the item before it (`attachCoupon`) when it fits. Otherwise it is a discount, as before. |
| Draft groups | `tax_groups`: `code`, `rate`, `net_minor`, `tax_minor`, at most 8. Net is gross minus tax when only those are printed. |
| Tax mode | `inferTaxMode`: the sums decide before the model. A total read before tax becomes that total plus the tax (`total_excludes_tax`). |
| Missing code | `inferTaxCodes` from the table (`tax_code_inferred`) |
| Checks | `scanTaxWarnings`: `tax_code_unknown`, `tax_groups_mismatch`, `tax_rate_mismatch`, `tax_group_net_mismatch`, `tax_group_empty`, `item_count_mismatch`, `savings_mismatch` |
| Draft to expense | `receiptDraftFromScan` turns the groups into `tax_groups` of the item split, with the printed tax of each code, or rate times its lines |

| `api.env` setting of every provider | Default | Meaning |
|---|---|---|
| `SCAN_PROVIDER` | none (off) | The provider, from the registry: `anthropic`. Any other value stops the start with the list. |
| `SCAN_TIMEOUT_SECONDS` | 90 (most 600) | Time for one scan |
| `SCAN_CONCURRENCY` | 1 (most 8) | Inferences at once |
| `SCAN_QUEUE_LENGTH` | 8 (most 100) | Jobs that wait |
| `SCAN_RESPONSE_FORMAT` | `json_schema` | Or `none` |

| `api.env` setting of the Claude API provider | Default | Meaning |
|---|---|---|
| `ANTHROPIC_API_KEY` | none | Required for `anthropic`. Server only. |
| `SCAN_ANTHROPIC_MODEL` | `claude-haiku-5-5` | Model name |
| `SCAN_ANTHROPIC_MAX_TOKENS` | 16000 (1024 to 32000) | Output token cap |
| `SCAN_ANTHROPIC_TIMEOUT_SECONDS` | 60, at most `SCAN_TIMEOUT_SECONDS` | Time for each try |
| `SCAN_ANTHROPIC_BASE_URL` | none | Tests only, with `API_ENV=development` |

#### The provider interface

A server provider is one module that exports a `ScanProvider` (`apps/api/src/scan/provider.ts`), listed once in `SCAN_PROVIDER_REGISTRY` of `scan/config.ts`:

| Part | Detail |
|---|---|
| `id` | The value of `SCAN_PROVIDER`, lower case |
| `envKeys` | Its own keys. A key of a provider that was not chosen stops the start. |
| `configure(get, shared, issues)` | Reads and checks its keys on top of the shared settings. Returns a `ScanConfig` (its own fields added, such as a key) or null with the problems. No problem text holds a secret. |
| `limitIssues(limits)` | Its own checks of the `scan` limits, after the shared one (each photo budget at least `maxPhotos`) |
| `open(config)` | Returns a `ScanReader`: `maxPhotos` and `read(images, options, signal)`, which returns the draft and its warnings, or throws `ScanRuntimeError` with a reason code |

These come from the registry: `SCAN_PROVIDERS`, the error text of `SCAN_PROVIDER`, and the keys checked with the scan off. A provider whose model writes the JSON of the scan schema wraps its call in `readerFromAnswers`. It parses and builds the draft as the Claude API provider does. Adding a provider: [Developer guide](../docs/guide/developer-guide.md), "Adding a receipt reader".

Item assignment after the scan uses `expense.items_assigned` ([03 Data model](03-data-model.md) section 4b).

#### Naming items (D65)

`POST /groups/{id}/scan/names` asks the same provider for readable item names. `ScanReader.nameItems` sends the printed names as numbered lines with its own prompt (`SCAN_NAMES_SYSTEM_PROMPT`), and the model answers by line number, or null for a name it cannot tell. The answer must match `ScanNamesModelOutput`; a line it leaves out counts as null. The call takes a free place of the scan queue and one photo of the budgets, and is not stored or logged. The prompt has no eval yet.

### 13.3 Guided camera

"Scan with camera" on the capture view opens a guided scanner inside the app. It helps the member capture a long receipt in sharp, overlapping pieces. It then hands them to the reader of 13.1 as ordinary photos. Device path only.

There are two ways to capture. A sweep is the main one, for a long receipt. Photos, one at a time, are the other, for a short receipt or a slow phone.

```mermaid
flowchart TD
  A["Scan with camera"] --> B{"Camera opens?"}
  B -->|"No: missing, refused, or failed"| F["Message, and the photo inputs as before"]
  B -->|"Yes"| L["Live view, paper outline, guidance"]
  L -->|"Sweep: Start"| W["Move down without stopping. The sharpest frame of each stretch is kept"]
  W -->|"Done, paper gone, or still at the end"| C["Core chooses the fewest frames that cover the receipt"]
  W -->|"Too few looks a second"| L2["Photos, with a note why"]
  L -->|"Photos"| P1["Photo 1: good enough for a moment, or the sharpest after a short wait"]
  P1 --> M["Member moves down the receipt"]
  M -->|"About a third still in view"| PN["Next photo, no wait for stillness"]
  M -->|"Place lost"| U["Go back to the last line in the strip"]
  U --> M
  PN -->|"Done"| R["Check: joined preview, retake, remove"]
  C --> R
  R -->|"Read the receipt"| S["Stitch of 13.1, one photo at a time"]
```

| Part | Detail |
|---|---|
| Camera | `getUserMedia` with the back camera (`facingMode: environment`), asking for 3840 by 2160. A browser gives the nearest size it can. Then a plainer request, then any camera. Continuous focus where the camera offers it. The size the camera really gives is read from the video and the track settings. |
| Resolution | The reader makes the paper 900 pixels wide (`STRAIGHT_PAPER_WIDTH`). The paper fills about seven tenths of the picture width. A portrait 1080 pixel stream gives about 750 pixels across the paper, so the reader enlarges it a little. A 2160 pixel stream gives about 1500, which is plenty. Below 960 pixels across (`minStreamWidth` in `CAPTURE_CONFIG`) the screen asks the member to hold the phone closer. |
| Stills | Photos: `ImageCapture.takePhoto` where the browser has it. Else `ImageCapture.grabFrame`. Else the video drawn on a canvas, as on iOS Safari. Sweep frames and the sharpest recent look are copied from the video at full size (`createImageBitmap`), then made JPEG files. |
| Looks | The app reads the video 320 pixels wide on each new video frame (`requestVideoFrameCallback`), at most about 20 a second in a sweep and 8 in photos. Where the browser has no frame callback, a timer does it. Core says what it sees. Sharpness uses a full size square from the middle, where the print is. |
| Paper | `findPaperEdges` of the reader finds the two edges. The outline is drawn as SVG over the video. Fill, tilt, and turn come from the edges. |
| Guidance | In order: too dark, no paper, something covers it, glare, move closer, move back, turn the phone, hold it flat, hold still, not sharp. The text is in a live region. |
| Sweep | After Start, every look is scored: sharpness, framing, and the travel from the look before. The sharpest frame of each fifth of a picture height of travel is kept as a JPEG. The others are let go at once. At most 30 frames are kept: past that, the frame whose loss leaves the smallest gap goes. When a look cannot be matched to the one before, the sweep says "Keep going" and keeps one frame every 0.6 seconds instead. The sweep ends on Done, a second with no paper, or 3 seconds still after a picture height of travel. Core then chooses the fewest kept frames that cover the travel with about 35 percent overlap, sharp ones first. Frames of unsure travel are all kept. The chosen frames go on like photos. |
| Pace | Over the last second: faster than 0.45 picture heights a second, or most looks blurred against the sweep's own sharp ones, says "A little slower". |
| Slow phone | Under 4 looks a second (`SWEEP_MIN_FPS`) after 1.5 seconds, the sweep cannot follow the travel. The camera goes to photos and says why. |
| First photo | The tolerant trigger (below) takes it. A ring fills on the way to it. |
| Trigger | Sharpness and steadiness are judged against the session's own recent looks, not fixed numbers. A photo comes when most looks of the last half second are good. After 1.5 seconds on paper the bar comes down step by step. At 3 seconds the sharpest look of the last 1.5 seconds is taken whatever it is. So a photo always comes while paper is in view. |
| Next photos | A row profile of the paper is kept for each photo. Its best match with the live view gives the travel down the receipt. A photo is taken near 30 percent overlap as soon as a look is good enough, with no wait for stillness. Under 15 percent the guidance says "Lost my place. Go back to the last line you see in the strip" and shows the last photo. No photo is taken blindly. After 2.5 seconds lost on paper, one photo is taken and marked "placed by reading": the merge places it by its lines. |
| Control | The shutter button always shows in photos and always works. Auto capture can be turned off. A light button shows when the camera has a torch. Done ends the capture. A vibration and a short white flash mark each photo. With reduced motion the flash does not show. |
| Details | A "Details" button, off by default, shows the live numbers: looks a second, stream and analysis size, focus, sharpness, its baseline and the bar, motion and its bar, the relaxation step, what held the last look back, and the sweep's kept and dropped frames, travel, speed, and sharpness range. "Copy numbers" copies a short text of the ranges of these numbers over the session to the clipboard. It holds no picture and no text from the receipt. Nothing is sent anywhere. |
| Check | The small pictures sit one under another by the measured travel, with no blending. Each photo can be retaken or removed. A retake always uses a photo. The reader reads the separate photos, never the joined picture. |
| Hand over | "Read the receipt" turns the stills into files. They go to the same entry as photos from the gallery. One photo reads the single photo way. Up to `SCAN_MAX_PHOTOS`. |
| Off | The tracks stop on Done, cancel, leaving the route, a hidden tab, and unmount. No look runs while the tab is hidden. Every kept frame is let go when the sweep ends or stops. |
| Privacy | The pictures stay in memory on the device. Nothing is sent or stored. The stills go with the photo list when the screen closes. |
| Headers | `Permissions-Policy` allows `camera=(self)` in `config/security-headers.caddy`. Microphone and the other features stay off. The video needs no CSP change: a stream is not a fetch. The ring and outline use SVG attributes, not inline styles. |
| Code | Core `receipt/capture/`: `frame.ts`, `travel.ts`, `analyze.ts`, `guide.ts`, `trigger.ts`, `sweep.ts`, `diagnostics.ts`, `layout.ts`, and `config.ts` with every threshold and why. App `features/scan/camera/` and `screens/scan/CameraView.tsx`, `CameraReview.tsx`. |

Browser support and limits:

- Chrome on Android has `ImageCapture` and often a torch. Stills there are full camera photos.
- iOS Safari has no `ImageCapture` and no torch control. Stills are video frames, often 1920 by 1080 or less.
- A browser with no `getUserMedia`, or a page that is not secure, shows a message and the photo inputs.
- The thresholds were set on drawn pictures, made up numbers, and a fake camera, not on phones. They are named constants in one file, each with a note on how it was chosen. "Copy numbers" from a phone is the way to tune them.
- Moving closer or further during a capture changes the scale, which the travel match does not model.
- A video file from the gallery is not read. Reading one would need the video seeked frame by frame, or WebCodecs where the browser has it. A minute of 4K video is a few hundred megabytes to decode. The sweep gives the same frames live with less memory.

### 13.4 Compare of the two readings

The reader on the device (13.1) and the server scan (13.2) both give a `ScanDraft`. The compare view lets the member see both and build one result. It is a choice, never automatic.

```mermaid
flowchart TD
  R["Review of one reading"] --> E{"Which reading is missing?"}
  E -->|"Server"| C["Words and a tap (consent)"]
  E -->|"Device"| D["Read on the device"]
  C --> S["Normal server scan: limits, progress, cancel"]
  S --> V["Compare view"]
  D --> V
  V -->|"Use this result"| M["Review with marks"]
  V -->|"Back"| R
  M -->|"Compare all"| V
```

| Part | Detail |
|---|---|
| Receipt reader | `packages/receipt-reader/src/compare/`. Pure, integer money. `compareScanDrafts(a, b)` aligns the lines in receipt order and returns rows: `equal`, `different` (with the fields: name, price, quantity, tax code, coupon), `only_a`, `only_b`. Each row has a stable id such as `a3b4`, `a5`, `b7`. |
| Alignment | A weighted longest common subsequence in `align.ts`. A pair scores from the price in minor units, the tax code, the coupon flag, and a name similarity that tolerates OCR noise. The name alone never makes a pair. Identical repeated lines pair in order. Order is never shuffled. |
| Checks | `checkScanDraft` uses `receiptDraftFromScan`, `checkReceiptTotal`, and `scanTaxWarnings`: the lines against the printed total, each code against its tax group, and the item and coupon counts. The result says which draft balances (`a`, `b`, `both`, `neither`). |
| Merge | `mergeScanDrafts(a, b, choices)` builds one draft from a choice for each row (a side, or `drop`) and one choice for the totals block and the tax table. It is checked with the `ScanDraft` schema and `receiptDraftFromScan` again. `takeAll('a' or 'b')` and `defaultChoices` make the usual choices. |
| App state | `features/scan/compare.ts`. The two readings and the choices live in memory in the scan screen, next to the scan's form draft. They hold drafts, never photos, and they are not stored with the expense. A reload loses them with the photos. A reading is kept only for the photos it was made from (`filesKey`). |
| Second reading | The scan screen calls the normal readers: `runScan` (limits, stages, cancel, failures, the photo cap of the server) and `runOnePhoto` or `runStitch`. A failure or cancel goes back to the review as it was. |
| Consent | `CompareConsent.tsx` shows `PrivacyHint`, the same component and strings as the capture view, for the provider of the server. The photos are sent only after the tap. |
| Views | `CompareView.tsx`: a header for each reading, one row for each line that differs (a radio group), runs of equal lines folded behind "n lines agree", a choice for the totals, "Use all from ...", and a footer that runs the core merge and checks on every choice. |
| Flags | When the second reading arrives, each line of Scanned receipt gets its row id, so the flags show after "Use this result" and after "Back" too (`features/scan/flags.ts`). A line the readers read differently has the flag "OCR and LLM differ"; its sheet shows "What each reader found" with "Use what … read" for each (`ReadsCard`). A line only one reader found has "Only the LLM found this" or "Only OCR found this", and one missing from the form shows as a row to add (`GhostRow`). The totals switch of the readers is `TotalsMark.tsx`. A tap or a hand edit settles a flag; hand edits are kept. Open flags do not stop "Use these items". |
| Capture setting | Both readers on in the reader control of the capture view ("On-device OCR" and "External LLM", toggle buttons; only the first is on by default). It reads on the device, shows the consent step, reads on the server, and opens the compare view. |

### 13.5 Receipt pictures and positions

The member can see what the reader saw and check where each line came from. The processed picture can stay with the expense.

```mermaid
flowchart LR
  P["Photos"] --> R["Reader: processed strips<br/>and a box for each line"]
  R --> F["fuse, merge, draft"]
  F --> V["Review: peek and viewer"]
  V -->|"Save"| K["Kept strips (attachments)<br/>and line positions (event)"]
  K --> M["Every member: peek and viewer"]
```

| Part | Detail |
|---|---|
| Positions | Each scanned line knows where it was read: the photo index and a box in that photo's processed picture, normalised 0 to 1. The box covers the whole printed item, both rows of a two row item. A coupon printed under it has a box of its own. `readReceiptLayout` keeps the place of each line, `mergeReceiptPages` keeps the placement of each photo in receipt order and the end of the totals block, and `layoutScanDraft` returns `item_positions` beside the items. |
| Overlap | A line seen on two overlapping photos keeps the better placed copy: the one farther from the photo edge ([04 Algorithms](04-algorithms.md) section 3.12). |
| Server lines | A server reading has no positions. When a device reading of the same photos exists (compare, 13.4), each server line takes the position of the device line it is aligned with. Otherwise it has none. A line added by hand has none. Editing a line's text or price keeps its position. |
| Review state | `ReviewLine.position` lives in memory with the processed pictures. The draft store in the session storage drops it, like the photos. |
| Viewer | `ReceiptViewer.tsx`, "What the reader sees". It opens from the camera review before reading, and from "See the photo" on Scanned receipt. For each photo: the original with the paper outline, the processed picture, and all processed strips joined in receipt order by the merge placements, with no blending. Read lines are outlined; a tap on one closes the viewer and opens that line's item. Buttons, pinch, wheel, and keys zoom and pan; arrows and Page keys move between photos. For the server path it shows what will be sent: `sentImages`, the same upright downscaled pictures, made with the attachment pipeline that strips all metadata. |
| Peek | `LinePeek.tsx`: a 44 px handle at the start of each placed line, "Show where this line was read". Hold on touch or hover with a mouse shows a magnified crop of the processed picture around the line, with the box outlined, the rest dimmed, and some context above and below. The panel sits above or below the row, never under the finger. Release or leave closes it. A tap, Enter, or Space pins it; Escape or a second tap closes it and focus goes back to the handle. No animation with reduced motion. Lines without a position have no handle. The compare marks show the crop beside the two readings. On the saved expense the rows are not edited, so holding the row itself peeks too. In Assign items the item's sheet shows the crop. |
| Drawing | Canvas for the crop and SVG for the viewer. Placement uses CSS classes only, so the strict CSP holds with no inline style. |
| Keep choices | On the Receipt card of Scanned receipt, one choice: "Keep the scanned lines". With processed strips of a device reading it is on by default and keeps them; while on, "Keep the whole redacted receipt" (off) and "Keep the original receipt" (off) refine it. With no strips (a server reading, one photo or several) it is off by default and keeps the originals. Its hint says the pictures are uploaded and stored on the server with the expense, so the group can view them later. |
| Default crop | Only the part from the first item to the end of the totals block is kept, plus a small margin. The payment slip below the totals is left out: card digits, merchant and membership numbers. When the reader found no totals, the whole receipt is kept and the screen says so. A strip with almost nothing of the kept part is left out. Each strip is its own picture. |
| Long receipts | An expense names at most 5 receipt pictures (`MAX_RECEIPT_PICTURES`), and a stitched receipt can have 12 strips. The strips are joined into one picture, each in its place of the joined view. A joined picture must keep 600 px of width (`KEEP_MIN_WIDTH_PX`) once fitted to the picture limits, or the width of its strips when they are narrower: about 20 widths long. Only a longer receipt is split into more pictures. The original photos are kept too only when they and the receipt pictures fit the 5 photos of an expense. What still does not fit is left out: the review says before the save how many of how many pictures are kept, and that the lines further down have no peek. Those lines are stored with no position. |
| Limit | Kept strips and originals together must fit `MAX_ATTACHMENTS_PER_OWNER` (5). Past it the screen says so, and the expense is saved without pictures. A group quota the server refuses later shows as the usual upload state of the photo. |
| Stored | `receipt_pictures` on the item split: the attachment of each kept strip, in receipt order, with its top in the joined view. `position` on each item line: the picture index and the box, rebased to the crop, as whole ten-thousandths (`RECEIPT_BOX_SCALE`). A combined line also stores `positions`, every place of it in receipt order. Optional fields, checked by I24 ([03 Data model](03-data-model.md)). They never change money. |
| After save | The peek and the joined viewer read the stored strips: from the device file store, or fetched once from the server. They work after sync and offline once fetched. Editing the expense keeps the positions of the lines that stay. A removed or missing strip shows no peek; the positions stay in the event. |
| Code | `features/scan/stitch/draft.ts` (places), `features/scan/keep-pictures.ts`, `features/scan/canvas.ts`, `features/scan/save.ts`, `features/receipt-pictures/`, `screens/receipt-pictures/`. |

### 13.6 PDF receipts and screenshots

Some shops send the receipt as a PDF in their app or by email. Others show it on a screen of their app. The scan reads both on the device. The rules are in [04 Algorithms](04-algorithms.md) section 3.13.

```mermaid
flowchart LR
  F["Picked file"] --> K{"Kind"}
  K -->|"PDF"| P["pdf.js in a worker:<br/>text layer, pictures"]
  K -->|"tall PNG screenshot"| S["Strips cut at blank rows"]
  K -->|"photos"| O["Photo path (13.1)"]
  P -->|"text page"| T["Lines from the text,<br/>page rendered for the viewer"]
  P -->|"scanned page"| R["Rendered, read like a photo"]
  P -->|"one slid picture"| S
  S --> R
  T --> J["One joined page, read once"]
  R --> J
  J --> V["Review (13.5)"]
```

| Part | Detail |
|---|---|
| Input | The file picker takes `image/*,application/pdf`. Its label is "Photo or PDF". One PDF per scan. A PDF picked with photos, or two PDFs, shows "Pick a PDF or photos". A file with no type and a name ending in `.pdf` is a PDF. On a wide window the screen has a drop area, and files dropped or pasted anywhere on the window are read (`useTakeReceiptFiles`). |
| Limits | `features/scan/pdf/constants.ts`: at most 10 MB (`PDF_MAX_BYTES`) and 12 pages (`PDF_MAX_PAGES`), at most 24 rendered strips. Each has its own message: too big, too many pages, locked (a password or encryption), damaged, nothing to read. |
| Library | `pdfjs-dist` 6.5.438 (Apache-2.0), pinned. `pdf/lib.ts` loads it with a dynamic import at the first PDF, so the entry chunk does not grow. Its worker is a module worker bundled by Vite (`pdf/pdf.worker.ts`), on the app's own origin. |
| Data files | Standard fonts, character maps, image decoders (WebAssembly) and colour profiles are copied at build time to `/pdfjs/6.5.438/` by `apps/web/pdf-assets.ts`, with their licences. The build stops when the package is another version. The scripting engine and the decoders for browsers without WebAssembly are left out. |
| CSP | Fonts are drawn as paths (`disableFontFace`), no system fonts, no XFA, no scripts in the PDF. A page is only ever drawn to a canvas. There is no viewer, no text layer DOM and no annotation layer. WebAssembly runs under `'wasm-unsafe-eval'` as for the device reader. |
| Cache | The pdf.js code chunk, its worker and the data files are not in the service worker precache. A cache-first runtime route keeps each one after its first use (`balance-pdfjs-6.5.438`). |
| Text pages | `ocrPageFromTextItems` makes an OCR page with confidence 100 and engine `pdf-text`. The page is rendered about 1400 pixels wide (scale 1 to 4) with the same view matrix, so each line's box is on the rendering. A tall page is rendered in strips cut between lines, each at most 4.2 million pixels. Each canvas is let go once its PNG is made. |
| Scanned pages | A page with little text and a large picture is rendered and read by the device reader (13.1), with no search for paper edges: a scan is flat. Scanned receipt says "This page was a picture, so it was read like a photo". |
| Slid picture | Some apps slide one tall receipt picture across the pages. The app takes that picture once from the PDF library and reads it as a long screenshot. |
| Screenshots | One picked PNG that looks digital and is more than 2.2 widths tall is cut into strips at blank rows. Each strip is read without the paper preparation, made 1480 pixels wide. A photo, a JPEG, or a dark screen keeps the photo path. |
| Join | The parts follow one another, so there is no overlap search. Their lines are joined into one page and read once (`joinPieces` in `stitch/draft.ts`). Two equal lines stay two lines. The places are given back to the parts for the viewer and the peek. |
| Review | The summary reads "PDF, 2 pages, 14 items" and "Read from the PDF's own text". No second reading is offered. The totals check and all edits stay. The photos panel is hidden: the parts of one file are not edited one by one. |
| Pictures | The rendered pages are the processed pictures: the viewer, the peek, the compare view and the kept pictures use them, with the default crop of 13.5. |
| Privacy | The PDF never leaves the device. Only when the member compares with the server reader (13.4) are the rendered page pictures sent, through the image path of 13.2 that strips all metadata. The PDF file and its metadata are never sent. |
| Code | `features/scan/pdf/` (`run.ts`, `read.ts`, `open.ts`, `lib.ts`, `constants.ts`), `features/scan/stitch/draft.ts`, `screens/scan/MergeSummary.tsx`. Eval: `pnpm --filter @balance/eval pdf-receipt <file>`. |

## 14. Tests

| Layer | Where | Tool | Notes |
|---|---|---|---|
| Unit | `packages/*/test`, `apps/*/test`, `tools/*/test` | Vitest | One Vitest project per package (`vitest.config.ts`) |
| Property | `packages/core/test/**/properties.test.ts`, `apps/web/test/sync/property.test.ts` | fast-check | Shares sum to total. Fold and transfer laws. |
| Saved logs | `packages/core/test/projection/saved` | Vitest | Old logs fold to their saved state |
| API and worker | `apps/api/test`, `apps/worker/test` | Vitest, PGlite | Real migrations on in-memory Postgres |
| Migrations on Postgres | `apps/api/test/db/migrations-postgres.test.ts`, `tools/ci/pg-major-upgrade.sh` | Vitest, Docker | Upgrades and parallel starts on Postgres 17 and 19. A dump from 17 restored on 19. |
| Web | `apps/web/test` (`sync/fake-server.ts`, `fake-stream.ts`) | Vitest, jsdom, fake-indexeddb | Sync, screens, export round trip, upgrades of databases that Dexie made, CSP text |
| End to end | `tests/e2e/specs` (36 specs) | Playwright | Real API on PGlite, memory object storage, built web app |
| Deploy config | `tools/ci/test/deploy-config.test.ts`, `deploy-scan.test.ts` | Vitest | Reads env examples and compose files |
| Docs | `tools/docs` | Vitest, mermaid-cli | `lint:docs` checks Mermaid, em dashes, sentence length, release wording |
| Scan eval | `tests/eval` | Script | Operator tool. Not in the test run. `claude-receipts` scores the hosted provider on local photos. |
| Hosted scan live check | `apps/api/test/scan/anthropic-live.test.ts` | Vitest | Skipped unless `SCAN_LIVE_TEST=1` and a key are set. Synthetic receipt only. |

| Privacy guard | Scope |
|---|---|
| Dependency deny-list | Every package name in every workspace `package.json` and in `pnpm-lock.yaml`. Groups: analytics, ads, tracking, error reporting. |
| Origin scan | Every `http://`, `https://`, `ws://`, `wss://`, or `//host` text in `apps/web/src`, `apps/web/index.html`, `apps/web/public`, `packages/core/src/payment`, and the Caddy files |
| Built output scan | `apps/web/dist`, including `ocr/`. Three dead jsdelivr defaults of the reader are allowed by file name. |
| Server outbound hosts | Every address text in `apps/api/src` and `apps/worker/src`. Each allowed host is pinned to the files that may name it: the rate provider in the worker, and `api.anthropic.com` in the hosted scan config and adapter only. A new outbound host needs a reviewed change of the list. |
| Request audit | `audit:requests` loads the built app in Chromium and fails on any other origin |
| CSP sources | Only the allowed sources (section 11.3) |
| Field words | No event or API field name holds email, phone, address, or similar words (`packages/schema/test/privacy-fields.test.ts`) |
| Release wording | `tools/docs` rules in `docs-lint.config.json` |

Lists live in `tools/ci/privacy-guards.config.json` and `tools/docs/docs-lint.config.json`.

The e2e harness (`tests/e2e/harness`) starts three servers.

| Harness server | Role |
|---|---|
| API | The real app on PGlite |
| Control server | Runs one worker tick with a clock that the test sets |
| Static server | Serves the built web app with the real security headers |

CI (`.github/workflows/ci.yml`) runs format check, lint, typecheck, unit tests, web build, request audit, docs lint, and e2e.
Run one package with `pnpm vitest run --project @balance/core`.

## 15. Build and deploy

The operator guide is [deploy/README.md](../deploy/README.md). This section only maps the parts.

| App | Build | Start |
|---|---|---|
| `apps/web` | `vite build` to `apps/web/dist` | Static files behind Caddy |
| `apps/api` | No build step. Image target `api`. | `node --import tsx src/main.ts` |
| `apps/worker` | No build step. Image target `worker`. | `node --import tsx src/main.ts` |
| Migrations | `drizzle-kit generate` | One-shot `migrate` service before `api` and `worker`. Both also run migrations at start, under the same lock, and find nothing. |

| Service | Image | Role |
|---|---|---|
| `preflight` | `postgres` | Stops the stack when an env file holds a placeholder password |
| `postgres` | `postgres:19-alpine` by digest | Database. Volume `postgres`, mounted at `/var/lib/postgresql`. |
| `migrate` | `api` | One-shot. Reads `config/migrate.env`. |
| `api` | `api` | HTTP API. No published port. Attachment files in volume `files` (filesystem driver). |
| `worker` | `worker` | Jobs of section 6. No port. Mounts the same volume `files` as `api`. |
| `web` | `web` (Caddy by digest) | The only published ports: host 80, 443, 443/udp to Caddy 8080 and 8443. Volumes `caddydata`, `caddyconfig`. |

| File | Content |
|---|---|
| `deploy/compose.yaml` | Services, networks `edge` and `backend`, four volumes. No secrets. |
| `deploy/Dockerfile` | Targets `api`, `worker`, `web`. Node and Caddy base images pinned by digest. |
| `config/Caddyfile` | Site, TLS, static files, `/v1` proxy, SSE flush, 3 MB body cap, no access log, admin API off |
| `config/security-headers.caddy` | CSP, Referrer-Policy, HSTS, nosniff |
| `config/api.env.example`, `worker.env.example`, `web.env.example`, `postgres.env.example`, `migrate.env.example` | Templates. Copy each to `config/<name>.env`. Real env files are ignored by git. |
| `config/limits.json` | Limits of section 12, read by API and worker |
| `.github/dependabot.yml` | Weekly update pull requests: `github-actions`, `npm`, `docker`, `docker-compose` |

`web.env` holds `SITE_ADDRESS` (the domain) and `API_UPSTREAM` (where `/v1` goes).

## 16. Known limits: not run for real, and not built

| Not run for real | Where | Note |
|---|---|---|
| Docker images and compose stack | `deploy/Dockerfile`, `deploy/compose.yaml` | Never built or started. `docker compose config` parses the files. |
| Caddy config | `config/Caddyfile`, `config/security-headers.caddy` | Never loaded by Caddy. Only the e2e static server used the headers. |
| Server reader evaluation | `tests/eval/src/run.ts` | Not run against the Claude API provider. It needs a key and bills each photo. |
| Settle Up file format | `packages/core/src/import/settleup` | Tested on fixtures only, not on a real export |
| On-device reader on real photos | `apps/web/src/features/scan/ocr` | Tested on one drawn receipt (spec 29) |
| Payment link formats, live provider calls | `packages/core/src/payment`, `apps/worker/src/rates` | Not checked against the real apps or the live provider |

The first deploy checklist is in [deploy/README.md](../deploy/README.md).

| Not built | State in code |
|---|---|
| Second rate provider (O5) | One adapter: `apps/worker/src/rates/frankfurter.ts`. Rate settings are in `worker.env`. |
| `config/rates.yaml` | Absent. It would hold provider order and URLs once a second provider exists. |
| Server `/export` | Absent. Export is made on the device. |
| UPI handle | Needs an event schema change |
| Recurrence interval and count | In `core` only. Not in the event schema. |
| Import batches in activity log and JSON export | Both still show raw batch events |
| Receipt languages other than English | One table file per language in `packages/receipt-reader/src/text` |

## 17. Feature to component map

Key: X = main work, o = supporting work. Feature cards are in [01 Features](01-features.md).

| Feature | core | schema | web UI | local store | service worker | api | worker | PostgreSQL | object storage | rate provider | scan runtime |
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
| F14 Receipt scan | X | X | X | | X | X | | | | | X |
| F15 Summaries | X | X | X | o | | o | | o | | | |
| F16 Privacy | | | X | o | X | X | | o | | | o |
