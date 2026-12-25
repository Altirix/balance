# Developer guide

This part of the documentation says how Balance is built. Start here, then read the reference documents.

To use the app, read the [user guide](README.md). To run a server, read the [operator guide](../../deploy/README.md).

| Section | Topic |
|---|---|
| 1 | The system on one screen |
| 2 | Repository layout |
| 3 | Run it locally |
| 4 | Run the tests |
| 5 | Where to start reading |
| 6 | The reference documents |
| 7 | Tech stack |
| 8 | Adding a receipt reader |
| 9 | Changing the database schema |
| 10 | Code quality checks |
| 11 | Making a release |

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


## 2. Repository layout

The repository is a pnpm workspace.

| Folder | What it holds |
|---|---|
| `packages/schema` | Zod schemas of events and requests, limits, IDs |
| `packages/core` | Pure money and event logic: splits, balances, simplification, currency, recurring rules, import |
| `packages/receipt-reader` | Pure receipt reading: camera guidance, OCR post-processing, layout reader, compare of two readings. Builds on core; core never imports it |
| `apps/api` | HTTP API, event store, operator tool (`src/admin/cli.ts`) |
| `apps/worker` | Tick loop: recurring bills, exchange rates, file clean up, retention |
| `apps/web` | The web app (PWA): screens, local store, sync engine, OCR worker |
| `tests/e2e` | Playwright tests that drive two browser phones |
| `tests/eval` | Scan model evaluation for operators. Not part of the test run. |
| `tests/fixtures` | Sample Splitwise and Settle Up files, sample receipts |
| `tools/ci` | Privacy guards, request audit, layering and deploy checks |
| `tools/docs` | The docs linter |
| `config` | Example settings, `limits.json`, Caddy files |
| `design` | The design map: each route paired with its board (`screens.json`), the board pictures, and the review sheet settings. See [docs/design/design-map.md](../design/design-map.md). |
| `deploy` | Compose files, Dockerfile, operator guide |
| `docs` | This documentation |

`tools/ci/test/layering.test.ts` holds the import rules between packages.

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

The README and the user guide show the app pictures in `docs/design/app`. To retake them, run `pnpm design:docs` (e2e spec 49 on the shared fixture `docs/design/fixture.json`). In CI, run the Design pictures workflow by hand. The design boards live in `docs/design/canvas`, and `pnpm design:boards` draws their pictures (see `docs/design/design-map.md`).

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

Check the styles and both themes without a browser (about 3 seconds): tokens set in light and dark, text contrast of every rule that sets a text colour and a background, `var()` names, colours outside the tokens, and class names with no style. Exceptions live in `apps/web/style-check.config.json`:

```bash
pnpm style:check
```

Make design review sheets (Before on `main` | After on this checkout | Board, light and dark, changed areas outlined). See [docs/design/design-map.md](../design/design-map.md):

```bash
pnpm design:review --screens balances,expenses
```

Check the docs:

```bash
pnpm --filter @balance/tools-docs lint:docs
```

[CONTRIBUTING.md](../../CONTRIBUTING.md) lists every check that CI runs.

Read the [testing rules](testing-rules.md) before you write or review a test. They end with a checklist for a sweep of the suite.

## 5. Where to start reading

| To understand | Read | Then the code |
|---|---|---|
| What each feature does | [User guide](README.md) | `apps/web/src/screens` |
| How the parts fit | Section 1 above | `apps/api/src/main.ts`, `apps/worker/src/main.ts`, `apps/web/src/sync` |
| The events | The schemas, with their tests | `packages/schema/src/events` |
| The money maths | The core package, with its unit and property tests | `packages/core/src/split`, `packages/core/src/balance` |
| What the screens show | [Design map](../design/design-map.md) and [board vs app](../design/README.md) | `apps/web/src/i18n` holds every text |
| What is stored 
## 6. The reference documents

| Document | Question it answers |
|---|---|
| [Contributing](../../CONTRIBUTING.md) | What does a change need before review? |
| [Testing rules](testing-rules.md) | What makes a good test, and how do I check one? |

## 7. Tech stack

| Part | Built with |
|---|---|
| Language and repository | TypeScript in a pnpm workspace |
| Web app | React and Vite, installable (PWA). IndexedDB is the store on the device (`src/db`, a small table layer and live queries). |
| Receipt reader on the device | PaddleOCR on ONNX Runtime Web (WebAssembly). One reader, behind an interface (D35). |
| API | Hono on Node |
| Data | PostgreSQL with Drizzle for events. S3-compatible storage for photos. |
| Worker | Recurring bills, exchange rates, clean up |
| Web server | Caddy |
| Tests | Vitest, fast-check, and Playwright |

## 8. Adding a receipt reader

Balance ships PaddleOCR on the device, and two readers on the server (D35): the Claude API, and any OpenAI-compatible endpoint. Each side has one interface. A new device reader is one module that `device.ts` loads. Nothing after the reader changes: the parsers, the review, money, events, and sync stay as they are.

A new reader must read better than nothing. A poor reading looks done and hides errors. Measure it first, and say the numbers in the pull request.

### 8.1 A device engine

```mermaid
flowchart LR
    mod["reader module<br/>files + createEngine"] --> dev["device.ts<br/>createDeviceReader"]
    dev -->|"createEngine(facts)"| eng["your OcrEngine"]
    eng -->|"OcrPage"| core["parsers of core"]
```

| Step | What to do |
|---|---|
| 1. Module | Add `apps/web/src/features/scan/ocr/<id>-engine.ts`. Export a `ReaderModule` (`device.ts`): `files(origin)` and `createEngine(facts)`. Copy the shape of `paddleReader` in `paddle-engine.ts`. |
| 2. Engine | `createEngine` returns an `OcrEngine`, or null when the reader cannot run on this device (for example no WebAssembly SIMD, from `DeviceFacts`). Null shows "We could not read the receipt on this device", and nothing is downloaded. The engine has `id`, `recognize(image, options)`, `terminate()` and `alive`. `recognize` gets the prepared picture as a PNG and returns an `OcrPage`: lines of text, each with a confidence from 0 to 100 and, when it has one, a box in the picture's pixels. It throws `OcrError`: `load` or `memory` when the reader cannot run here, `timeout`, `aborted` at once on an abort, `failed` for the rest. Run the work in a module worker of the app origin, and end it on `terminate`. |
| 3. Load | Point the default `load` of `createDeviceReader` in `device.ts` at the new module, with a dynamic `import()` so it stays out of the main bundle. Switch only when the new reader is better on the bake-off. |
| 4. Measure first | See step 10: the switch waits for the numbers. |
| 5. Files | `files(origin)` returns a `ReaderFileSet` (`assets.ts`): a cache name that starts with `balance-ocr-` and holds the version, and each file with its URL under `/ocr/<folder>/`, its size, and its SHA-256. The download checks each hash before `cache.put`, and removes the caches of other readers. |
| 6. Build | Add the reader to `READER_SOURCES` in `apps/web/ocr-assets.ts`, so the build copies its files and stops on a wrong version or hash. Models made for the reader go in `apps/web/ocr-models/`. |
| 7. Licences | Add a section to `apps/web/ocr-models/NOTICE.md` with each package, model, and licence, and copy the licence text next to it when it is new. |
| 8. Service worker | Add a `CacheFirst` route for the new folder in `apps/web/pwa.config.ts`, same origin and `pathname.startsWith`, as the PaddleOCR route. Keep `ocr/**` out of the precache. |
| 9. Privacy guard | `pnpm --filter @balance/web build`, then the privacy guard in `tools/ci` reads `apps/web/dist`. A URL in the new files fails it. If the library holds a dead default (a CDN path it never uses), name that prefix by file in `builtOutputScan.allowedPrefixes` of `tools/ci/privacy-guards.config.json`, with the reason. Never allow a host for all files. The CSP stays as it is: `'wasm-unsafe-eval'` and `worker-src 'self'`. |
| 10. Measure | Add the engine to `tests/eval/src/ocr-bakeoff.ts` and run `pnpm --filter @balance/eval ocr-bakeoff` on the local receipt photos. Compare lines found and money fixes with `v4-en:soft`. Add the result to `tests/eval/results/ocr-bakeoff.md`. |
| 11. Tests | A unit test like `apps/web/test/ocr-device.test.ts` ("another reader module"): pass the module as `load` to `createDeviceReader`, scan through `runOnePhoto`, and check the draft. Check that `createEngine` gives null where the reader cannot run. |

### 8.2 A server provider

```mermaid
flowchart LR
    env["SCAN_PROVIDER"] --> reg["config.ts<br/>registry"]
    reg -->|"configure, limitIssues"| cfg["scan/config.ts"]
    reg -->|"open(config)"| rd["ScanReader"]
    rd -->|"read(images, options, signal)"| svc["scan/service.ts"]
```

| Step | What to do |
|---|---|
| 1. Module | Add `apps/api/src/scan/<id>.ts` that exports a `ScanProvider` (`scan/provider.ts`). Copy the shape of `anthropic.ts`. |
| 2. Interface | `id` is the value of `SCAN_PROVIDER`. `envKeys` lists its own keys; a key of a provider that was not chosen stops the start. `configure(get, shared, issues)` reads and checks the keys and returns a `ScanConfig` with its own fields, or null with the problems in `issues`. No problem text may hold a key or any part of one. `limitIssues(limits)` adds its own checks of the `scan` limits. `open(config)` returns a `ScanReader`. |
| 3. Reading | `ScanReader.read(images, { baseCurrency }, signal)` gets the photos of one receipt in order, top first, and returns `{ draft, warnings }`. The service checks it with `ScanJobResponse`. Throw `ScanRuntimeError` with a reason code (`runtime_unavailable` gives the group its scan back) and a fixed detail word, never provider text. Rethrow an abort of `signal`. A provider whose model writes the JSON of `scanModelJsonSchema` wraps its call in `readerFromAnswers`, which parses and builds the draft as the Claude API provider does, with `SCAN_SYSTEM_PROMPT`. |
| 4. Safety | Use a fixed address, or one only the operator sets. Refuse redirects. Read the answer up to a cap (`readText`). Send the photos and the fixed instructions only, nothing of the request. Never log a photo, an answer, or a key. |
| 5. Registry | Add the module to `SCAN_PROVIDER_REGISTRY` in `scan/config.ts`. The error text of `SCAN_PROVIDER` follows from it. |
| 6. Settings | Add its keys, commented, to `config/api.env.example`, and a settings table to `deploy/README.md`. The photo budgets `apiImagesPerIp` and `apiImagesPerGroup` apply to every provider. |
| 7. Tests | A test with a fake server, as `apps/api/test/scan/anthropic.test.ts` does with a fake `fetch`: the request, each failure, and that no key or provider text reaches a log or an answer. A config test, and the registry test of `apps/api/test/scan/provider-registry.test.ts`: register the provider in a registry passed to `parseScanConfig`, then scan through the real routes. |
| 8. Privacy | Say in the operator guide where the photos go and what the provider keeps. If the photos leave the server, set `sentTo` of the config to where they go, in members' words. The status route sends it as `sent_to`, and the app shows it before the member sends. Null gets the generic words, which say only that the server reads the photo. |

## 9. Changing the database schema

The schema lives in `apps/api/src/db/schema`. The migrations live in `apps/api/drizzle`. A server upgrades from any earlier release by running every migration in order. So each one must work on a database with real rows.

```mermaid
flowchart LR
    edit["Edit the schema"] --> gen["pnpm --filter @balance/api db:generate"]
    gen --> review["Read the SQL. Add a comment at the top."]
    review --> test["pnpm test"]
    test --> ci["CI: drift check; Database workflow: Postgres 17 and 19, major upgrade"]
```

### 9.1 How migrations run

| Fact | Detail |
|---|---|
| Runner | `apps/api/src/db/migrations/runner.ts`. It keeps the table `drizzle.__drizzle_migrations` of drizzle-orm. |
| Lock | Each run takes the advisory lock `MIGRATION_LOCK_KEY`. The API, the worker, and the `migrate` job can start at once. One migrates; the others wait. |
| One transaction | All pending migrations apply in one transaction. A failure leaves the database as it was. |
| Prefix check | The applied rows must match the first files: same hash, same `when`, same order. |
| Newer database | More applied rows than files means a newer release migrated it. The start stops. Old code never writes to a newer schema. |
| Edited file | A changed hash stops the start. The message names the migration. |
| Folder check | `readMigrationFolder` stops on a gap in the numbers, a `when` that does not grow, or a `.sql` file outside the journal. |
| Status | `pnpm --filter @balance/api db:migrate --status` lists the pending migrations and changes nothing. Exit code 3 means some are pending. |

### 9.2 Rules for a new migration

| Rule | Why |
|---|---|
| Never edit or delete a migration that is on `main`. Add a new one. | Servers have applied it. A changed file stops every start. |
| Generate with `db:generate`, then read the SQL. | drizzle-kit can drop and add a column where you meant a rename. That loses the data. |
| After a merge, regenerate a migration that is not on `main` yet. | Two branches can make the same number. The folder check refuses it. |
| Write each step so it works on a table with rows. A new `NOT NULL` column needs a default, or a fill step before the constraint. | Servers have data. A step that only works on an empty table fails there. |
| Change in two releases: add the new shape, then drop the old one in a later release. | The worker and the API can run different releases for a short time during an update. |
| No `CREATE INDEX CONCURRENTLY` and no other step that cannot run in a transaction. | All pending migrations run in one transaction. |
| A new check on a big table: add it `NOT VALID`, then `VALIDATE CONSTRAINT` in the next statement. | The check then scans the table without blocking writes for the whole scan. |
| Never update or delete rows of `events`. A trigger refuses it. | The log is immutable (D04, D05). A new event shape gets a new `schema_version`; old events must still fold. |
| Use `text` with a check, not `char(n)` or `varchar(n)`. Use `timestamptz`, never `timestamp`. Use `bigint` for counters. | Changing a type later rewrites the table. These types never need a change. |
| Name every constraint and index. | A later migration must drop it by name. |

### 9.3 Tests that guard upgrades

| Test | What it proves |
|---|---|
| `apps/api/test/db/migrations.test.ts` | Folder rules, the prefix check, rollback. Every earlier migration count upgrades to the same schema as a fresh database. Rows of the first live release survive. A database made by the drizzle-orm migrator is accepted. |
| `apps/api/test/db/migrations-postgres.test.ts` | The same upgrade check on a real server, and six processes that start at once. Runs when `BALANCE_TEST_POSTGRES_URL` is set. CI runs it on Postgres 17 and 19. |
| CI step "Migrations match the schema" | `drizzle-kit generate` finds no change. A schema edit with no migration fails. |
| `tools/ci/pg-major-upgrade.sh` | A database migrated on 17, dumped and restored on 19, has the same schema and rows, and no pending migration. |

To run the real server tests on your machine, start a Postgres and pass its URL:

```bash
docker run -d --name balance-pg -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:17-alpine
BALANCE_TEST_POSTGRES_URL=postgres://postgres:postgres@localhost:5432/postgres pnpm vitest run --project @balance/api apps/api/test/db/migrations
```

## 10. Code quality checks

Each pull request runs these checks in CI. Each one has a command, so you can run it before you push.

CI has three tiers, each with an aim and a limit. Every job of a tier has the limit as its `timeout-minutes`, so a job that runs longer fails. At the end, `tools/ci/tier-time.sh` prints the run's time from its start and how long it waited for a free runner, and warns past the aim or the limit. That check never fails the run, because other pull requests can fill the runners.

| Tier | Runs | Aim | Limit | What it checks |
|---|---|---|---|---|
| Dev (`.github/workflows/dev.yml`) | Every push to a branch other than `main`, and `pnpm ci:dev` on your machine | 1 min | 3 min | Only what the branch changed since `main`: format and lint of the changed files, the typecheck of every package from a cached build state, and at most 25 unit test files that are changed, import a changed file, or carry its name (`tools/ci/src/dev-check.ts`). It is not a required check. |
| Pull request (`ci.yml` and the Database, Mutation and CodeQL workflows) | Every pull request | 5 min | 15 min | The table below. Main's ruleset requires it. |
| Release (`release.yml`) | A `v` tag, or by hand | 30 min | 60 min | The pull request set in full (both themes), the whole mutation run, images, Lighthouse and the history scans. |

`pnpm ci:dev` takes the merge base with `origin/main` as its base, or the commit you name (`pnpm ci:dev HEAD~1`). It keeps the typecheck state in `node_modules/.cache/balance-dev`, so the first run is slower. The workflow keeps that folder in the Actions cache, seeded nightly from `main`.

A pull request runs only the checks that are fast or that its changes can break. So it starts few jobs and waits less for a free runner. The rest run nightly on `main` and in the release. A merge into `main` starts no CI run of its own, because the pull request already ran on the change. To get a fresh `main` run sooner, open Actions, then CI, then Run workflow on `main`, or run `gh workflow run ci.yml --repo Altirix/balance --ref main`:

| Check | Pull request | Nightly on `main` and release |
|---|---|---|
| Format, lint, types, module graph, build, bundle size, request audit (`check` job) | Always | Always |
| Board pictures match their sources (`boards` job, `pnpm design:boards --check`) | When it changes `docs/design` or `tools/ci/src/design-review` | Always |
| Audits, dependency review and docs lint (`audit` job) | Always | Always |
| Unit tests in five parts, then coverage | Always | Always |
| End-to-end tests in six jobs (spec 49, the scan specs and the rest, two each) | Always. Spec 49 scores the light theme, and dark only for the boards the pull request changes. | Always. Spec 49 scores light and dark. |
| Postgres 17 and 19 and the major upgrade (Database workflow) | When it changes the schema, migrations, `apps/api/src/db`, `deploy` or the lockfile (`paths` in `.github/workflows/database.yml`) | Always |
| Mutation testing of changed lines (section 10.4) | When it changes `packages/core` | Release: every shard in full |
| CodeQL (section 10.6) | Always | Always |

| Check | Command | Fails when |
|---|---|---|
| Coverage | `pnpm test:coverage` | Coverage falls under the floor in `vitest.config.ts`. |
| Complexity and test lint | `pnpm lint` | New code breaks a rule of section 10.2. |
| Dead code | `pnpm knip` | A file or a dependency is not used. An export is not used outside its file. |
| Changed-line coverage | `pnpm --filter @balance/tools-ci diff-coverage coverage/lcov.info origin/main` | Under 80% of the code lines the pull request changes are covered (`tools/ci/diff-coverage.config.json`). |
| Duplication | `pnpm duplication` | More than 1% of the source lines are copies (`.jscpd.json`). |
| Module graph | `pnpm depcruise` | Two modules load each other, a package imports a layer it may not, or a `@balance/` import does not resolve (`.dependency-cruiser.mjs`). A screen loads the data layer (section 10.10). |
| The six rules | `pnpm rules:check` | A ratchet rises above the base, or a source file has no area or two, a function is written twice, or a code file is in no typecheck (section 10.10). |
| New tests | `pnpm --filter @balance/tools-ci burn-in origin/main` | A unit test that the pull request adds or edits fails in one of up to 10 shuffled rounds without a retry (`new-tests` job, section 10.11). |
| Mutation testing of changed lines | section 10.4 | A changed line of the money logic has a mutant that no test notices: score under 75%. |
| Security scan | CodeQL (section 10.6) | CodeQL finds a security problem. |
| Bundle size | `pnpm --filter @balance/tools-ci bundle-size`, then `pnpm --filter @balance/tools-ci precache-size --dir apps/web/dist` | A script or style file is over its budget (`apps/web/.size-limit.json`; a warning from 90% does not fail), or the files the service worker downloads on install are over their raw limit (`tools/ci/precache-size.config.json`). Build first. |
| Accessibility | e2e spec `48-accessibility.spec.ts` | axe finds a WCAG 2.2 AA problem on a main screen, in light or dark. |
| Workflows | `actionlint` (section 10.8) | A workflow has a syntax or expression error, or shellcheck finds a problem in a `run:` script. |
| Workflow security | `zizmor .github/` | An action is not pinned by SHA, a checkout keeps its token, or a trigger or cache is unsafe (`.github/zizmor.yml`). |
| Shell scripts | `git ls-files -z '*.sh' \| xargs -0 shellcheck` | shellcheck finds a problem in a script. |
| Secrets | `gitleaks dir .` | A file holds something that looks like a key or token (`.gitleaks.toml`). |
| Dockerfile | `docker compose -f tools/ci/audit/compose.yaml run --rm hadolint` | hadolint finds a warning or error in `deploy/Dockerfile` (`.hadolint.yaml`). |
| Known vulnerabilities | `pnpm audit --prod` | A production dependency has a moderate or worse advisory. Dev dependencies only warn. |
| New dependency | dependency review in the `audit` job (pull requests only) | The pull request adds a production dependency with a moderate or worse advisory. |
| Workspace manifests | `pnpm exec sherif` | Two packages ask for different versions of one dependency, or a manifest breaks another sherif rule. |
| Licences | `pnpm --filter @balance/tools-ci licences` | A production dependency has a licence outside `tools/ci/licences.config.json`. |

The release workflow runs the slower checks. These are mutation testing of the whole money logic (section 10.4) and Lighthouse (section 11). It also scans the three images and runs gitleaks over every commit (section 10.8).

### 10.1 Coverage

CI runs the unit tests with coverage and adds a table by package to the run summary. The `coverage` artifact holds `lcov.info` for editors.

The thresholds are a floor just under today's coverage. When coverage goes up, raise the floor in the same change.

On a pull request, CI also checks the lines it adds or changes. At least 80% of those that are code must run in a test. The summary lists the uncovered ones by file. Lines that are not code, such as types and comments, do not count.

### 10.2 Lint rules for complexity and tests

| Rule | Where | Limit |
|---|---|---|
| `sonarjs/cognitive-complexity` | `src` | 20 a function |
| `max-lines-per-function` | `src` | 120 lines, with no blank and comment lines |
| `max-depth` | `src` | 4 nested blocks |
| `eqeqeq` | `src` | `===` and `!==`, except `== null` |
| `@typescript-eslint/no-floating-promises`, `no-misused-promises`, `await-thenable` | `src` | Every promise is awaited, returned, or given a `.catch`. `void promise` does not count. |
| `@typescript-eslint/switch-exhaustiveness-check` | `src` | A `switch` on a union names every member, or has a `default`. |
| `react-hooks/rules-of-hooks`, `react-hooks/exhaustive-deps` | `apps/web/src` | Only hooks may be named `use…`. An effect that leaves out a dependency on purpose says why in its disable comment. |
| `vitest/expect-expect` | `test` | Each test asserts. Helpers named `expect*`, `assert*`, `push*`, `check` and `importAndCheck` count. |
| `vitest/no-conditional-expect` | `test` | No assertion behind an `if` or in a `catch`. Use `expect(...).rejects` or `toThrow`. |
| `vitest/no-disabled-tests`, `vitest/no-focused-tests` | `test` | No `skip` or `only`. |

The complexity limit is 20, not 15. Below 20, splitting a function mostly spread readable code over single-use helpers. Split a part out when it has a name of its own, is shared, or is worth testing alone. Do not split only to lower the score.

#### Banned patterns

These patterns are errors (`eslint/banned-patterns.js`, tested in `tools/ci/test/lint-banned-patterns.test.ts`).

| Pattern | Rule | Where | Instead |
|---|---|---|---|
| `useEffect`, `useLayoutEffect`, `useState`, `useMemo`, `useCallback` | `no-restricted-imports`, `no-restricted-syntax` | `apps/web/src` | A store (`src/state/store.ts`), or derive the value while rendering. |
| Two or more boolean states in one component or hook | `react-risk/no-boolean-state-flags` | `apps/web/src` | One state with a union, such as `'idle' \| 'saving' \| 'error'`. |
| `fetch`, `XMLHttpRequest`, `axios` | `no-restricted-globals`, `no-restricted-properties`, `no-restricted-imports` | `apps/web/src`, except `src/api` | Call the server through `src/api`. |
| A promise that is not awaited, returned or caught | `@typescript-eslint/no-floating-promises` | `src` | `await`, or `.catch(...)`. |
| A component defined inside another | `@eslint-react/no-nested-component-definitions` | `apps/web/src` | Define it at the top level. |
| The array index as a `key` | `@eslint-react/no-array-index-key` | `apps/web/src` | A stable id of the item. |
| A number left of `&&` in JSX (paints `0`) | `@eslint-react/no-leaked-conditional-rendering` | `apps/web/src` | `count > 0 && ...`. |
| `export default` | `no-restricted-exports` | everywhere but `*.config.*` | A named export. |
| A prop handed down more than two levels | `react-risk/no-prop-drilling` | `apps/web/src` | A store, a context, or pass the child in as `children`. `className`, `style`, `id`, `aria-*` and `data-*` do not count. |
| `querySelector`, `getElementById` and the other DOM queries | `no-restricted-syntax` | `apps/web/src` | A ref. |
| `any`, and `as` (but `as const`) | `@typescript-eslint/no-explicit-any`, `consistent-type-assertions`, `no-unsafe-*` | `src` | Check unknown data with a zod schema. |

A real exception takes an inline disable that names the rule and gives a reason after `--`:

```ts
// eslint-disable-next-line no-restricted-exports -- Playwright loads globalSetup by default export
```

A disable without a reason, a disable of every rule, and a disable that hides nothing are errors.

Code that broke a rule when it came in is listed in `eslint-suppressions.json`. New code must pass. When you fix an old hit, run `pnpm lint:prune` to shrink the list. Never add to the list by hand.

### 10.3 Dead code, duplication and bundle size

`knip.json` names the entry files that knip cannot find by itself, such as scripts that tests and tools start. It also names dependencies that are read by path.

The bundle budgets are brotli sizes (`apps/web/.size-limit.json`); the precache budget is a raw size (`tools/ci/precache-size.config.json`). Each has two tiers:

- **Warning** from 90% of the limit (`warnAt` in `tools/ci/size-budgets.config.json`). CI passes but puts a "Size budget" warning on the run and a table in the job summary. Start a slim-down then, before a feature pushes it over.
- **Limit**: CI fails above it.

The limits sit about 13% above the sizes on 17 Dec 2026, so a normal change fits and a few days of growth set off the warning before anything fails. Raise a limit only with a reason in the pull request, and keep the same rule: the size after the change should be under 90% of the new limit.

Where each budget should get to:

| Budget | Size (17 Dec) | Warning from | Limit | Target |
|---|---|---|---|---|
| Start page script | 202.6 kB | 207 kB | 230 kB | 150 kB |
| Start page styles | 13.9 kB | 14.4 kB | 16 kB | 10 kB |
| Receipt scan script | 60.2 kB | 63 kB | 70 kB | 60 kB |
| All app scripts, without the PDF and OCR libraries | 522.9 kB | 540 kB | 600 kB | 350 kB |
| Precache (raw) | 2,188 kB | 2,250 kB | 2,500 kB | 1,500 kB |

Lower a limit when a change brings its size down, so the gain stays.

When the size check fails, CI rebuilds with sourcemaps and prints the ten sources that fill most of the start chunk. To see the same list locally:

```sh
pnpm --filter @balance/web exec vite build --sourcemap --outDir /tmp/web-map --emptyOutDir
pnpm --filter @balance/tools-ci chunk-sources --dir /tmp/web-map/assets --top 20
```

Start-up code must not import a module that pulls in a screen-only library. For example, `features/account/session.ts` holds the account session so that `main.tsx` does not load the passkey library.

The build writes preload links into `index.html` for the start page's copy, chunk and two fonts (`apps/web/first-load.ts`). A screen of the first load must not fetch its parts when its module loads: they would hold up the start page. Give them to `prepareScreen` (`app/lazy.tsx`) instead.

ESLint checks each import as it is written (section 2). dependency-cruiser checks what each file really loads, after package entry points and re-exports. Type-only imports do not count as a cycle, because they vanish at build. TypeScript 7.0 has no API that dependency-cruiser can use, so it parses with swc.

### 10.4 Mutation testing

Stryker changes the money logic of `packages/core` one small edit at a time. Then it runs the core tests. A change that no test notices is a "survived" mutant: a test is missing or too weak.

Each shard names modules of `packages/core/src`. A module is a folder, or a single file named without `.ts`, at any depth (`projection/apply`). A test fails when a module in `stryker.shards.json` no longer exists, so a moved file cannot drop out unseen. A folder split over shards lists every part. A test fails when a file of it is in no shard, or in two.

The release runs one job a shard, all at the same time, on GitHub's runners. Each shard takes about 40 minutes or less, so the release takes about an hour. When a shard grows past that, split it: add a shard to `stryker.shards.json` and the release picks it up.

| Shard | Modules of `packages/core/src` |
|---|---|
| `split` | split |
| `balance-money-refund` | balance, money, refund |
| `fx-payment-budget` | fx, payment, budget, preset, roster, summary |
| `recurrence-suggest` | recurrence, suggest |
| `projection-apply` | projection/apply, project |
| `projection-invariants` | projection/invariants, state, rates, errors |
| `projection-draft` | projection/draft, rollback |

Run one shard on your machine. It takes from 20 minutes to 2 hours on 4 cores:

```bash
STRYKER_SHARD=split pnpm mutation
```

The report is `reports/mutation/<shard>.html`. A shard fails under a score of 75%. Error message texts are not changed, because no test reads them word for word.

Some mutants change nothing a caller can see, for example a fast path that gives the same answer as the slow one. Do not write a test for those. Mark the line and give the reason, so the next person does not chase it:

```ts
// Stryker disable next-line ConditionalExpression: the slow path gives the same result
```

A pull request that changes `packages/core` runs Stryker on its changed lines in the shard modules. The Mutation (changed lines) workflow runs it (`.github/workflows/mutation-changed.yml`). `tools/ci/src/changed-mutants.ts` turns the diff into `file:from-to` ranges, and `stryker.config.mjs` reads them from `STRYKER_MUTATE`. It runs in five parallel parts (`changed-mutants <base> <part>/5`), so each part ends within the pull request tier's 15 minute limit, and the `mutation-changed` job passes when all five pass. The reports are the `mutation-changed-1` to `-5` artifacts. Run the same on your machine:

```bash
STRYKER_MUTATE="$(pnpm --silent --filter @balance/tools-ci changed-mutants origin/main)" pnpm mutation
```

The shard folders live in `stryker.shards.json`.

To check a few files quickly, run Stryker on those files only, with a throwaway incremental file:

```bash
STRYKER_SHARD=split pnpm mutation --mutate packages/core/src/money/money.ts --incrementalFile /tmp/stryker.json
```

### 10.5 Flaky tests

CI runs the unit tests in five parts of about the same length on five runners (`unit` job, split by the times in `tools/ci/unit-timings.json`, which `pnpm test:timings` writes; a stale file only makes the parts uneven, with a warning, `--shard`, Vitest blob reports; in each part the files run longest first), and the `coverage` job merges them (`vitest run --merge-reports --coverage`): one test report and the coverage floor over all of them. It runs them with `--retry 2`, and the tests of each file in a shuffled order (`--sequence.shuffle`) seeded with the run ID, so a test that depends on another test fails or shows as flaky ([TR8](testing-rules.md#tr8-independent)). To replay that order, run `pnpm vitest run --sequence.shuffle --sequence.seed=<run ID>`. A test that passes only on a retry is listed in the run summary under "Flaky tests" (`test-results/flaky.json` is in the `coverage` artifact), and it fails the `coverage` job unless it is in `tools/ci/known-flaky.json`. That list may only shrink: `pnpm rules:check` (check `flaky`) fails when a test is added to it.

A flaky test is a bug in the test or in the code. Fix it. Do not add retries to it.

### 10.6 Security scan

CodeQL scans the TypeScript and JavaScript code on each pull request, on each push to `main` (pull requests are compared with it), and once a week (`.github/workflows/codeql.yml`). It runs the default and extended security queries on source and tooling, not on tests (`.github/codeql/codeql-config.yml`). Findings show under Security, Code scanning, and on the pull request.

A finding is fixed, or dismissed in GitHub with the reason. Do not turn a query off to get a clean run.

### 10.7 Badges

The badges at the top of `README.md` show the latest results on `main`. CI and CodeQL use GitHub's own workflow badges. The others are shields.io endpoint badges, with no outside coverage service.

The Badges workflow (`.github/workflows/badges.yml`) writes them. It runs after each CI run on `main` that passes (nightly or started by hand), and after each Release run.

| Badge | Source | Updated by |
|---|---|---|
| Coverage | Line coverage in `coverage-summary.json` | Nightly CI on `main` |
| Mutation score | All the shard reports of section 10.4 | Release |
| Lighthouse performance, accessibility | Lowest median score of the pages in `lighthouserc.json` | Release |

`tools/ci/src/badges.ts` turns the reports into one JSON file a badge. `tools/ci/publish-badges.sh` commits the files to the `badges` branch. Labels and colour steps are in `tools/ci/badges.config.json`. A report that is missing leaves its badge as it was.

To try the tool locally:

```bash
pnpm test:coverage
pnpm --filter @balance/tools-ci badges "$PWD/badges" --coverage "$PWD/coverage/coverage-summary.json"
```

The `badges` branch holds only these files. Do not merge it into `main`.

### 10.8 Supply chain and workflow audits

The `audit` job of CI checks the workflows, the secrets, the dependencies, their licences and the Dockerfile. It takes about a minute, beside the other jobs. The tools are pinned in `tools/ci/audit`, which also says how to run them locally ([tools/ci/audit/README.md](../../tools/ci/audit/README.md)).

| Tool | Settings | A finding that is not a problem |
|---|---|---|
| actionlint, with shellcheck | none | Fix it. shellcheck takes `# shellcheck disable=SCxxxx` with a reason on the line before. |
| zizmor | `.github/zizmor.yml` | `# zizmor: ignore[<audit>]` on the flagged line, with the reason in a comment above. |
| gitleaks | `.gitleaks.toml` | A made-up test value: add it to an allow-list there, with its path. A real secret: revoke it first, then remove it. |
| hadolint | `.hadolint.yaml` | `# hadolint ignore=DLxxxx` on the line before, with a reason. |
| pnpm audit | none | Update the package. When no fixed version exists, add `pnpm.auditConfig.ignoreGhsas` to `package.json` with the reason. |
| Licence check | `tools/ci/licences.config.json` | Add the licence to `allowed` once it is known to be fit to ship under PolyForm Noncommercial 1.0.0, or the package to `packages` with the reason. |

Actions in the workflows are pinned by commit SHA, with the version in a comment. Dependabot updates the SHA and the comment, and waits 7 days after a version is published (`.github/dependabot.yml`).

pnpm does not install a version published less than a day ago (`minimumReleaseAge`). It also refuses a version published with less trust than an earlier one (`trustPolicy: no-downgrade`). Both are set in `pnpm-workspace.yaml`. When a dependency update fails with `ERR_PNPM_TRUST_DOWNGRADE`, check the package's recent releases before you add it to `trustPolicyExclude`.

At release, Trivy scans the three images and fails on a high or critical vulnerability that has a fix. It also writes an SBOM of each image. gitleaks reads every commit, and lychee checks the links of the docs (a warning only, in the job summary).

The Deploy smoke workflow (`.github/workflows/deploy-smoke.yml`) starts the stack of `deploy/compose.yaml` from the commit. It runs nightly on `main` and in each release, never on a pull request. Its script, `tools/ci/deploy-smoke.sh`, checks these:

| Part | Check |
|---|---|
| Start | Preflight refuses the example passwords. Every service gets healthy, and every one-shot service exits 0. |
| Edge, through Caddy | The health route, the CSP, the cache headers, no `Alt-Svc`, and the 3 MB body limit. |
| Database | The API and the worker connect as the app role, which is no superuser. |
| Operator tool | `groups create` works in the `api` container. |
 Run it on your own machine with Docker and nothing on ports 80 and 443: `tools/ci/deploy-smoke.sh`. It refuses to start when `config/*.env` exists.

The Caddy of the web image is a Go module, `deploy/caddy/go.mod` and `go.sum`. Dependabot updates it like the audit tools.

All workflow jobs run on GitHub's runners. Never add a self-hosted runner to this repository. The repository is public, and a pull request from a fork can point any workflow's `runs-on` at it.

### 10.9 Merging past red checks

The ruleset of `main` requires four checks:

| Check | Workflow |
|---|---|
| `CI result` | CI: fails when any job of `ci.yml` failed |
| `postgres` | Database |
| `mutation-changed` | Mutation (changed lines) |
| `analyze` | CodeQL |

[claude/reviews/required-checks.md](../../claude/reviews/required-checks.md) has the commands that set them, and their rollback. Database and Mutation (changed lines) start on every pull request. When the pull request changes nothing they check, they skip their work and pass.

A pull request merges when its checks are green. It may merge past a red check only when both of these hold:

1. Every failing check also fails on `main`, for the same screens (or the same tests).
2. The pull request touches none of those screens.

Do not judge this by eye. When CI is red on a pull request, the `red-vs-main` job compares its failing checks with the latest finished CI run on `main` (nightly, or started by hand). It writes the verdict in the run summary: "Unrelated, safe to merge", or a table of the checks that are the pull request's own. Run the same comparison locally. It reads GitHub with `gh api`:

```bash
pnpm ci:red-vs-main --pr <number>
```

It exits 0 when every red check is unrelated and 1 when one is not. While the run is still going it exits 2. It compares the jobs of the CI workflow only. A red or unfinished run of another workflow on the same commit is always "not safe". The `red-vs-main` job runs the pull request's own copy of the tool. So its verdict is advice for the person who merges, not a gate. A check counts as unrelated only when:

| Check | Unrelated when |
|---|---|
| e2e jobs | Each failed test fails on `main` too, at the same steps (for spec 49, the same screens), with the same errors outside a step. The pull request does not change the screen's boards, or name the screen in `screens.json`, `drift.json` or the spec. Its light drift score is within `tolerance` of `drift.json` from `main`'s, so the pull request does not change how the screen looks. |
| Unit tests | Each failed test (from the `coverage` job's log) fails on `main` too, and the pull request does not change its test file. A coverage floor failure is never unrelated. |
| Any other job | Never: `check`, `boards` and `audit` have no screens to compare. Fix them. |

The e2e jobs print their failed tests and steps as one line of JSON, `E2E_FAILURES [...]` (`tests/e2e/support/failure-reporter.ts`, CI only). A run from before that line existed cannot be compared, so the verdict is "not safe".

### 10.10 The six rules and their ratchets

The six rules of 0.6 are listed in [CONTRIBUTING.md](../../CONTRIBUTING.md#the-six-rules), with their commands. CI runs `pnpm rules:check --base HEAD^1` beside lint in the `check` job. It takes about 10 seconds. The code is in `tools/ci/src/rules`, with tests in `tools/ci/test/rules-*.test.ts`.

| Check | Compares | Fails when |
|---|---|---|
| Lint ratchet | Per rule: `eslint-suppressions.json` entries plus inline `eslint-disable` comments, now and on the base | Any rule rises. The error names the files where it rose. |
| Duplication ratchet | jscpd clones and duplicated lines, now and on the base, both with today's `.jscpd.json` | Either rises. The error names the new copies. |
| Copies | Every named function of `apps/*/src` and `packages/*/src` (`tools/ci/src/rules/copies.ts`) | Two have the same body under any names, or an app has its own function with the name of one that a package offers. |
| Typed | The tsconfig files of the `typecheck` scripts (`tools/ci/src/rules/typed.ts`) | A TypeScript file, or a script in `apps/*/public`, is in none of them. |
| One-offs ratchet | The `oneOffs` list of `docs/design/parts.json`, now and on the base | The list grows. |
| Screen boundary | `screens-no-data-layer`, `features-never-import-screens` and `components-no-features` in `.dependency-cruiser.mjs` | A screen or component loads the data layer at run time, outside the known list; a shared component loads a feature module at run time (it takes plain values and callbacks). |
| Boundary ratchet | `tools/ci/depcruise-known-violations.json`, now and on the base | The list gains an entry. |
| Area map | Each file of `apps/*/src`, `packages/*/src` and `tools/*/src` against `areas.json` | A file has no area, or two. |

The base is the commit the change goes onto. CI passes `HEAD^1`, the base of the merge commit. Locally it is the merge base with `origin/main`. When that commit is not in the checkout, each ratchet compares with `tools/ci/rules-baseline.json` and warns.

Stale bookkeeping warns and never fails:

- A count in `tools/ci/rules-baseline.json` above today's count. Run `pnpm rules:baseline`, which only lowers counts.
- A known boundary breach that is fixed. `pnpm depcruise` names it. Run `pnpm depcruise:baseline`, which only drops fixed entries.
- A glob in `areas.json` that matches no file. Remove it.

The known boundary list holds the breaches from before the rule. Fixing them is the pass 2 target, so the list should end empty.

### 10.11 Checks that need no new test

Each of these came from a bug that every other check let through. They look at the whole app, so a new screen, table or event is covered with nothing to add.

| Check | Where | Fails when |
|---|---|---|
| Counted expenses | Types: `CountedState` in `packages/core/src/counted.ts` | Balances or a summary are worked out from a state that still holds upcoming expenses. This is a type error. `everyExpense` is only for checking a log against itself, such as a backup file. |
| Totals agree | `apps/web/test/totals-agree.test.ts` | Two places show another total or balance for the same history, on any day. |
| Texts on screen | `rawTexts` in `tools/ci/src/screen-text.ts`, after every web test and on every screen of e2e spec 49 | A stored date (`2026-12-22`), `undefined`, `NaN` or an unfilled `{name}` is shown. |
| Words that do not fit | `cutOffTexts` in the same file, on every screen of e2e spec 49 | A box cuts its text off, or text runs past the side of the window. The app's own words wrap; only text a person typed may be cut, with `--typed: 1` beside the ellipsis in the CSS. |
| Console errors | `apps/web/test/setup.ts`, in every web test | React or the app reports an error that the test does not expect. A test that expects one spies on `console.error`. |
| Places in the copy | `apps/web/test/copy-places.test.ts` | A sentence sends people to a screen or button that no copy names. |
| Someone to split with | `apps/web/test/split-offers.test.ts` | An expense on some date offers nobody. |
| Server tables | `apps/api/test/db/tables.test.ts` | A table has no limit on its growth, or keeps rows of a deleted group. |
| Older apps | `tools/ci/test/wire-contract.test.ts` | Apps on the last release cannot read what this one writes, and the release notes do not say "Update every device". |
| Growth of work | `packages/core/test/projection/growth.test.ts` for every event type, `apps/web/test/growth.test.ts` for what screens and files are worked out from | Four times the history takes far more than four times the work, as when each row reads the whole group. It counts steps, not time, so a slow machine does not matter. |
| Addresses | `apps/web/test/addresses.test.tsx` | A route crashes or shows nothing when the IDs or the search of its address are hostile, such as `__proto__`. |
| IDs in a backup | `apps/web/test/backup-ids.test.ts` | An event field that holds an ID keeps the old group's ID in a restored backup. |
| Request budgets | `apps/api/test/routes/budgets.test.ts` | A route has no request budget. |
| Queries of one group | `tools/ci/test/group-queries.test.ts` | A server query on a group's rows does not name the group, and is not in the list of those that look across groups. |
| Code that only tests use | `knip.shipped.config.ts`, in `pnpm knip` | No shipped file uses an export. Mark one that a test must reach with `@internal`. The public functions of a package are not looked at. |
| New tests | `tools/ci/src/burn-in.ts` | A new or changed unit test is flaky. |

After a release that older apps cannot read, record what it reads, so the next notes start clean:

```bash
pnpm contract:released v0.8.0
```

## 11. Making a release

A release takes one run of the Release workflow. Write the notes in `docs/releases/<version>.md` first, for example `docs/releases/0.4.2.md` for `v0.4.2`, and merge them. Then start the workflow on `main` with the version: open Actions, then Release, then Run workflow, and type the version, or run:

```bash
gh workflow run release.yml --repo Altirix/balance --ref main -f version=0.4.2
```

The version is a number such as `0.2`, `0.2.1`, or `0.2.0-rc.1` for a pre-release. The run checks the commit `main` is on when it starts. Only when every check passes does it create the tag `v<version>` on that commit and publish the release. A failed run makes no tag, so the same version can be used again after the fix.

The `version` job stops the run at once when the run is not on `main`, the notes file is missing, or the tag already exists.

Pushing a `v*` tag yourself still works for a commit on `main`: the run checks and releases that commit. The `version` job stops a tag on any other commit. A `v*` tag never moves and is never deleted. The tag ruleset is in [claude/reviews/required-checks.md](../../claude/reviews/required-checks.md).

| Job | What it does |
|---|---|
| `version` | Reads the version (from the input or the pushed tag) and checks its format, the notes file, that the tag is new, and that a pushed tag's commit is on `main`. |
| `ci` | Runs every job of the CI workflow, with both themes of spec 49 and the board pictures check. |
| `database` | Runs the Database workflow: migrations on Postgres 17 and 19, and the major upgrade. |
| `deploy-smoke` | Runs the Deploy smoke workflow: builds the images, starts the compose stack and checks it (section 10.8). |
| `mutation` | Runs every mutation shard of section 10.4 (`stryker.shards.json`) at the same time. |
| `lighthouse` | Builds the web app and packs it. Runs Lighthouse three times on the start page and on Create group. Budgets are in `lighthouserc.json`. |
| `images` | Builds the `api`, `worker` and `web` images of `deploy/Dockerfile` and saves each one as a file. Nothing is pushed to a registry. Scans each image with Trivy and writes its SBOM (section 10.8). |
| `secrets-history` | Runs gitleaks over every commit. |
| `links` | Checks the links of the docs. A broken link is a warning in the job summary and does not stop the release. |
| `release` | Once every check passed, creates the tag (run by hand) and publishes its GitHub release. Attests where each file was built. |

The release notes are `docs/releases/<version>.md`, then the list of pull requests merged since the last release. The release holds these files:

| File | What it is |
|---|---|
| `balance-api-<version>.docker.tar.gz`, `balance-worker-...`, `balance-web-...` | The three images. `docker load` reads them, see [deploy/README.md](../../deploy/README.md#use-the-release-images). |
| `balance-web-static-<version>.tar.gz` | The built web app, for any static server. |
| `mutation-reports-<version>.zip`, `lighthouse-reports-<version>.zip` | The reports of the slow checks. |
| `balance-api-<version>.sbom.cdx.json`, `balance-worker-...`, `balance-web-...` | A CycloneDX SBOM of each image: every package in it. |
| `licences-<version>.md` | The licence of each production dependency. |
| `SHA256SUMS-<version>.txt` | The checksum of each file. |

Each file also has a signed build provenance attestation. This shows that the Release workflow of this repository built it, on `main`:

```bash
gh attestation verify <file> --repo Altirix/balance \
  --signer-workflow Altirix/balance/.github/workflows/release.yml --source-ref refs/heads/main
```

`--repo` alone accepts a file that any workflow of the repository signed, on any branch. A release from a pushed tag was built on the tag: use `--source-ref refs/tags/v<version>` for it.

After the run, the Badges workflow updates the mutation and Lighthouse badges of the README.

Beside the checks, so it never holds up the tag or the end of the run, the `screenshots` job runs the Design pictures workflow (`.github/workflows/design-pictures.yml`) on the commit being released: it takes every picture in `docs/design` again (`pnpm design:docs`, `pnpm design:parts` and `pnpm design:boards`), uploads them as the `design-pictures` artifact and, when a picture changed, opens a pull request named "Design pictures after vX". If the release fails and runs again with the same version, the same branch and pull request are updated. Run that workflow by hand (Actions, Design pictures, Run workflow) to retake the pictures from any branch for review. Opening the pull request needs the repository setting "Allow GitHub Actions to create and approve pull requests" (Settings, Actions, General). With it on, any workflow job that has `pull-requests: write` can also approve a pull request. That does no harm while `main` asks for no approval. Turn the setting off before the ruleset asks for one. A pull request opened with the workflow's token starts no `pull_request` run, so the workflow starts the checks that `main` requires (CI, Database, Mutation (changed lines), CodeQL) on the pictures branch itself and turns on auto-merge: the pull request merges once they pass. That needs "Allow auto-merge" in the repository settings (Settings, General); without it the workflow warns and the pull request waits for a person, with its checks already run. It holds pictures only.

When a check fails, no release and no tag are made. Fix it on `main` and run the workflow again with the same version. A tag that exists never moves: a fix after a release ships as the next patch version.

To run every check with no release, run the workflow with the version left empty, on any branch. The reports and the built files are artifacts of the run.

### 11.1 Mutation testing on your own machine

The mutation jobs of a release run on GitHub's runners, like every other job. A self-hosted runner is not offered for them. The repository is public. A runner registered to it takes any job whose `runs-on` names its labels. That includes the job of a fork's pull request that edits a workflow. GitHub cannot limit a runner of a personal repository to the Release workflow.

To see the mutation results sooner, run a shard on your own machine. The shard names are in `stryker.shards.json`:

```bash
STRYKER_SHARD=<shard> pnpm mutation
```

The report is in `reports/mutation`. `STRYKER_CONCURRENCY` sets the test runners (default: one per core, less one). On GitHub's runners the repository variable `RELEASE_STRYKER_CONCURRENCY` sets the same.

After you publish, bump the pinned commit in [Altirix/nix-packages](https://github.com/Altirix/nix-packages), as its `balance/README.md` says.

