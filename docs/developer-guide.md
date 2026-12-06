# Developer guide

This part of the documentation says how Balance is built. Start here, then read the reference documents.

To use the app, read the [user guide](guide/README.md). To run a server, read the [operator guide](../deploy/README.md).

| Section | Topic |
|---|---|
| 1 | The system on one screen |
| 2 | Repository layout |
| 3 | Run it locally |
| 4 | Run the tests |
| 5 | Where to start reading |
| 6 | The reference documents |
| 7 | Tech stack |

## 1. The system on one screen

Every change is an event, and events are never edited or deleted. A new expense, an edit, a payment, a member leaving, and an undo are all events. Each event gets its own ID on the phone. Balances come from replaying the log, with the same code on the phone and on the server.

```mermaid
flowchart LR
    subgraph phone["Phone (browser)"]
        ui["Web app<br/>React"]
        log[("Event log<br/>IndexedDB")]
    end
    ui -->|"new event"| log
    log -->|"replay: balances, activity, undo"| ui
    log <-->|"push and pull over HTTPS"| caddy["Caddy"]
    caddy --> api["API<br/>Hono on Node"]
    api --> pg[("Event log<br/>PostgreSQL")]
    api --> files[("Photos<br/>S3 or folder")]
    worker["Worker<br/>recurring bills, rates, clean up"] --> pg
    api -->|"live update: new head"| caddy
```

That one log gives three features:

| Feature | How the log gives it |
|---|---|
| Activity log with undo | The log is the history. Undo adds a new event that restores the earlier state. |
| Offline sync | A phone keeps its events and sends them later. Sending the same event twice makes one copy. |
| Correct history | Roster changes are dated events. A flatmate who leaves in May does not change the bills of March. |

| Rule | Detail |
|---|---|
| No accounts | A group link holds a secret token. The server stores only its hash. |
| One append path | Pushes from phones and posts by the worker go through the same transaction. |
| No calls between processes | The API and the worker share the database. They never call each other. |
| Pure core | `packages/core` has no I/O, no clock, and no random. Phone and server fold events with it. |
| Own origin only | The browser talks to its own server. The content security policy enforces it. |

[02 Architecture](02-architecture.md), section 1, has the full picture with every part.

## 2. Repository layout

The repository is a pnpm workspace.

| Folder | What it holds |
|---|---|
| `packages/schema` | Zod schemas of events and requests, limits, IDs |
| `packages/core` | Pure money and event logic: splits, balances, simplification, currency, recurring rules, import |
| `apps/api` | HTTP API, event store, operator tool (`src/admin/cli.ts`) |
| `apps/worker` | Tick loop: recurring bills, exchange rates, file clean up, retention |
| `apps/web` | The web app (PWA): screens, local store, sync engine, receipt reader |
| `tests/e2e` | Playwright tests that drive two browser phones |
| `tests/eval` | Scan model evaluation for operators. Not part of the test run. |
| `tests/fixtures` | Sample Splitwise and Settle Up files, sample receipts |
| `tools/ci` | Privacy guards, request audit, layering and deploy checks |
| `tools/docs` | The docs linter |
| `config` | Example settings, `limits.json`, Caddy files |
| `deploy` | Compose files, Dockerfile, operator guide |
| `docs` | This documentation |

Section 2 of [02 Architecture](02-architecture.md) gives the import rules between packages.

## 3. Run it locally

You need Node 22 or newer and pnpm 10. Install the dependencies:

```bash
pnpm install
```

The development API needs a PostgreSQL database (version 17 is used in the stack). It reads its settings from the environment, not from a file. The web dev server sends `/v1` requests to port 3000.

Start the API in one terminal. Use your own database address:

```bash
API_ENV=development API_PORT=3000 \
DATABASE_URL=postgres://balance:balance@localhost:5432/balance \
OBJECT_STORAGE_DRIVER=memory LIMITS_FILE=../../config/limits.json \
pnpm --filter @balance/api dev
```

Start the web app in a second terminal, then open the address it prints:

```bash
pnpm --filter @balance/web dev
```

`API_ENV=development` accepts the example passwords and the in-memory file store. Never use it on a server. `config/api.env.example` lists every setting.

To retake the screenshots of the README and the user guide, run `pnpm screenshots`.

## 4. Run the tests

Run the unit tests. They include the privacy guards and the layering checks:

```bash
pnpm test
```

Run one package:

```bash
pnpm vitest run --project @balance/core
```

Run the end-to-end tests. They build the web app, start the API on an in-memory database, and drive two browser phones:

```bash
pnpm --filter @balance/e2e exec playwright test --trace off
```

Check the docs:

```bash
pnpm --filter @balance/tools-docs lint:docs
```

[CONTRIBUTING.md](../CONTRIBUTING.md) lists every check that CI runs.

## 5. Where to start reading

| To understand | Read | Then the code |
|---|---|---|
| The words and the rules | [00 Decisions](00-decisions.md), sections 2 and 4 | |
| What each feature must do | [01 Features](01-features.md) | `apps/web/src/screens` |
| How the parts fit | [02 Architecture](02-architecture.md), sections 1, 2, and 8 | `apps/api/src/main.ts`, `apps/worker/src/main.ts`, `apps/web/src/sync` |
| The events | [03 Data model](03-data-model.md), sections 3 and 4 | `packages/schema/src/events` |
| The money maths | [04 Algorithms](04-algorithms.md), sections 1, 2, and 5 | `packages/core/src/split`, `packages/core/src/balance` |
| What the screens show | [05 User flows](05-user-flows.md) | `apps/web/src/i18n` holds every text |
| What is stored | [06 Privacy](06-privacy.md) | `tools/ci/privacy-guards.config.json` |

## 6. The reference documents

| Document | Question it answers |
|---|---|
| [00 Decisions](00-decisions.md) | Which rules and choices does everything else follow? What does each term mean? |
| [01 Features](01-features.md) | What can Balance do, and how do we know a feature works? |
| [02 Architecture](02-architecture.md) | How is the system built, and how do the parts talk? |
| [03 Data model](03-data-model.md) | Which events and tables hold the data? Which rules must stay true? |
| [04 Algorithms](04-algorithms.md) | How do splits, rounding, currency, simplification, and import work? |
| [05 User flows](05-user-flows.md) | What does each screen do? This is the design reference. The [user guide](guide/README.md) is for people who use the app. |
| [06 Privacy](06-privacy.md) | What do we promise, and how do we enforce it? |
| [Security reviews](reviews/README.md) | Which weaknesses did the reviews find, and are they fixed? |
| [Contributing](../CONTRIBUTING.md) | What does a change need before review? |

## 7. Tech stack

| Part | Built with |
|---|---|
| Language and repository | TypeScript in a pnpm workspace |
| Web app | React and Vite, installable (PWA). Dexie (IndexedDB) is the store on the device. |
| Receipt reader on the device | PaddleOCR on ONNX Runtime Web (WebAssembly), with Tesseract.js as the fallback |
| API | Hono on Node |
| Data | PostgreSQL with Drizzle for events. S3-compatible storage for photos. |
| Worker | Recurring bills, exchange rates, clean up |
| Web server | Caddy |
| Tests | Vitest, fast-check, and Playwright |
