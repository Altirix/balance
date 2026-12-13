# Build plan

This file holds the unit plan with model assignments. It obeys `docs/00-decisions.md`. Fable is the orchestrator. Fable plans units, assigns models, and merges.

## 1. Timeline

Dates are relative. Week 1 is a neutral start date. They are not commitments.

```mermaid
gantt
    title Balance delivery, relative weeks
    dateFormat YYYY-MM-DD
    axisFormat W%W
    section Phases
    M0 Foundation           :m0, 2025-01-06, 2w
    M1 Core                 :m1, after m0, 6w
    M2 Household            :m2, after m1, 5w
    M3 Travel               :m3, after m2, 6w
    M4 Switch and settle    :m4, after m3, 4w
    M5 Smart                :m5, after m4, 4w
```

| Phase | Weeks | Cumulative weeks |
| ----- | ----- | ---------------- |
| M0    | 2     | 2                |
| M1    | 6     | 8                |
| M2    | 5     | 13               |
| M3    | 6     | 19               |
| M4    | 4     | 23               |
| M5    | 4     | 27               |

## 2. Phase table

| Phase                | Goal                                                     | Features                                        | Exit criteria (demonstrable, testable)                                                                                                                                                                                                                                                                                                                                                                |
| -------------------- | -------------------------------------------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M0 Foundation        | A repository that builds, tests, and gates every change. | F16 (CI part)                                   | `pnpm install && pnpm test` passes on a clean clone. CI runs lint, typecheck, tests. CI fails when a test page calls a third-party origin. Event log projection passes property tests.                                                                                                                                                                                                                |
| M1 Core              | Share a link, add expenses, see transfers, settle.       | F01, F02, F03, F08 (log), F10 (shell), F12, F16 | Two devices join one group by link. Each device adds expenses in all five split methods. Shares always sum to the total. Transfers match the exact minimum for groups up to 20 members. A partial settlement changes balances. The app opens offline and queues events. Security review has no open high finding.                                                                                     |
| M2 Household         | A group that lasts for months.                           | F05, F06, F07, F08 (rollback), F15              | A member who joins mid-month appears in default participants only from the join date. A monthly bill on day 31 posts on month end. The worker catches up after 3 missed days. A rollback restores state and keeps the log. The summary matches a hand-computed fixture. A group can set a PIN and rotate its link.                                                                                    |
| M3 Travel            | A group that works abroad and offline.                   | F04, F09, F10 (full sync)                       | An expense in a foreign currency keeps its locked rate after rates change. Offline, the app shows a provisional rate and replaces it on sync. Two offline devices sync with a conflict notice and no lost event. An attachment has no EXIF data and is 1600 px or less.                                                                                                                               |
| M4 Switch and settle | Leave Splitwise, pay in one tap.                         | F11, F13                                        | Payment links open the right app with the right amount on test fixtures. "Mark as paid?" records a settlement. CSV, PDF, and JSON export. JSON re-import gives equal balances. A Splitwise sample import gives equal balances. A group can be deleted.                                                                                                                                                |
| M5 Smart             | Scan a receipt and assign items by tap.                  | F14                                             | The image goes only to the local scan runtime. No external request in the scan test. The user reviews items before save. Any member can assign items for any member. Assigned items plus tax and tip sum to the total in the property test. Over-quota scans get a clear refusal. With scan off, the scan button is hidden and manual entry works. The server keeps no scan image after the job ends. |

## 3. Work breakdown

Rules for all tables:

- Sizes: S is under half a day. M is about one day. L is about two days of agent time.
- One unit fits one agent session.
- Fable assigns the model per section 10 of this file.
- Opus or Fable reviews every Opus unit before merge.

### 3.1 M0 Foundation

| Unit  | Work unit                                                    | Package or app  | Depends on   | Model  | Size |
| ----- | ------------------------------------------------------------ | --------------- | ------------ | ------ | ---- |
| M0-01 | pnpm workspace and tsconfig files                            | root            | none         | Haiku  | S    |
| M0-02 | Lint, format, and Vitest config files                        | root            | M0-01        | Haiku  | S    |
| M0-03 | Money type and ISO 4217 minor-unit table (D09)               | packages/core   | M0-01        | Opus   | M    |
| M0-04 | Event envelope and Zod schemas, UUIDv7 IDs (D04, D06)        | packages/schema | M0-01        | Opus   | M    |
| M0-05 | Event log projection engine                                  | packages/core   | M0-03, M0-04 | Opus   | L    |
| M0-06 | Postgres schema and Drizzle migrations for groups and events | apps/api        | M0-04        | Opus   | M    |
| M0-07 | Docker Compose files, one file per config (Postgres, MinIO)  | deploy          | M0-01        | Haiku  | S    |
| M0-08 | CI pipeline for lint, typecheck, unit tests                  | .github         | M0-02        | Haiku  | S    |
| M0-09 | CI check that fails on third-party requests                  | tools/ci        | M0-08        | Sonnet | M    |
| M0-10 | fast-check harness and money generators                      | packages/core   | M0-03        | Sonnet | M    |
| M0-11 | Diagram lint and text check (sentence length, no em dash)    | tools/docs      | M0-01        | Haiku  | S    |
| M0-12 | Hono API skeleton with health route                          | apps/api        | M0-01        | Sonnet | S    |

### 3.2 M1 Core

| Unit  | Work unit                                                                         | Package or app | Depends on          | Model  | Size |
| ----- | --------------------------------------------------------------------------------- | -------------- | ------------------- | ------ | ---- |
| M1-01 | Group create, 128-bit token, hash-only storage (D01)                              | apps/api       | M0-06, M0-12        | Opus   | M    |
| M1-02 | Event push and pull, idempotent, server sequence (D06)                            | apps/api       | M0-05, M1-01        | Opus   | L    |
| M1-03 | Split methods equal, exact, percent, weight with largest remainder rounding (D10) | packages/core  | M0-03               | Opus   | L    |
| M1-04 | Item split method                                                                 | packages/core  | M1-03               | Opus   | M    |
| M1-05 | Balance projection and debt simplification, exact DP and greedy (D16)             | packages/core  | M0-05, M1-03        | Opus   | L    |
| M1-06 | Property tests for splits, balances, simplification                               | packages/core  | M0-10, M1-04, M1-05 | Sonnet | M    |
| M1-07 | Web shell: Vite, React, PWA manifest, service worker, Dexie                       | apps/web       | M0-01, M0-02        | Sonnet | M    |
| M1-08 | Join flow and "Who are you?" screen (D02)                                         | apps/web       | M1-01, M1-07        | Sonnet | M    |
| M1-09 | Expense form screen with split method picker                                      | apps/web       | M1-03, M1-04, M1-07 | Sonnet | L    |
| M1-10 | Balances, transfers, and partial settlement screens                               | apps/web       | M1-05, M1-07        | Sonnet | L    |
| M1-11 | Activity log screen                                                               | apps/web       | M1-02, M1-07        | Sonnet | S    |
| M1-12 | Client outbox and basic push when online                                          | apps/web       | M1-02, M1-07        | Opus   | L    |
| M1-13 | CSP headers, rate limits, group storage quota (D24, D25)                          | apps/api       | M1-02               | Sonnet | M    |
| M1-14 | Playwright offline test: add expense offline, then sync                           | tests/e2e      | M1-09, M1-12        | Sonnet | M    |
| M1-15 | Security review of link, token, sync API, CSP                                     | repo           | M1-12, M1-13        | Opus   | M    |

### 3.3 M2 Household

| Unit  | Work unit                                                                  | Package or app                 | Depends on          | Model  | Size |
| ----- | -------------------------------------------------------------------------- | ------------------------------ | ------------------- | ------ | ---- |
| M2-01 | Roster with active periods and default participants (D14, D15)             | packages/core                  | M1-05               | Opus   | M    |
| M2-02 | Rollback event and projection (D05)                                        | packages/core, packages/schema | M1-02               | Opus   | L    |
| M2-03 | Recurrence maths: weekly, monthly, yearly, month-end clamp, catch-up (D18) | packages/core                  | M0-03               | Opus   | L    |
| M2-04 | Recurring worker posts events as author "system"                           | apps/worker                    | M2-03, M1-02        | Opus   | L    |
| M2-05 | Preset model and apply logic (F07)                                         | packages/core                  | M1-03               | Sonnet | M    |
| M2-06 | Roster screen with join and leave dates                                    | apps/web                       | M2-01               | Sonnet | M    |
| M2-07 | Rollback action in the activity log                                        | apps/web                       | M2-02, M1-11        | Sonnet | M    |
| M2-08 | Recurring bill screens                                                     | apps/web                       | M2-04               | Sonnet | M    |
| M2-09 | Preset screens                                                             | apps/web                       | M2-05               | Sonnet | S    |
| M2-10 | Category seed list with icons                                              | packages/schema                | M0-01               | Haiku  | S    |
| M2-11 | Category summaries and charts on the client (D23)                          | apps/web                       | M2-10, M1-07        | Sonnet | L    |
| M2-12 | Property tests for roster, recurrence, rollback                            | packages/core                  | M2-01, M2-02, M2-03 | Sonnet | M    |
| M2-13 | Playwright tests for rollback and recurring catch-up                       | tests/e2e                      | M2-07, M2-08        | Sonnet | M    |
| M2-14 | Group PIN and link rotation (D03) with Fable review                        | apps/api, apps/web             | M1-01, M1-15        | Opus   | M    |

### 3.4 M3 Travel

| Unit  | Work unit                                                         | Package or app          | Depends on   | Model  | Size |
| ----- | ----------------------------------------------------------------- | ----------------------- | ------------ | ------ | ---- |
| M3-01 | Rate provider adapter, Frankfurter, fetch job, cache table (D12)  | apps/worker             | M0-07        | Sonnet | L    |
| M3-02 | Second rate provider adapter (O5)                                 | apps/worker             | M3-01        | Sonnet | M    |
| M3-03 | Currency conversion and rate lock on the expense date (D11)       | packages/core           | M1-03        | Opus   | L    |
| M3-04 | Provisional offline rates and replace on sync (D13)               | apps/web, packages/core | M3-03        | Opus   | M    |
| M3-05 | Multi-currency UI: currency picker, rate override                 | apps/web                | M3-03, M3-01 | Sonnet | L    |
| M3-06 | Full sync: pull cursor and Server-Sent Events (D08)               | apps/api, apps/web      | M1-02, M1-12 | Opus   | L    |
| M3-07 | Sync conflict resolution, last writer wins, conflict notice (D07) | packages/core, apps/web | M3-06        | Opus   | L    |
| M3-08 | Image resize to 1600 px WebP and EXIF removal (D19)               | apps/web                | M1-07        | Sonnet | M    |
| M3-09 | Attachment upload API with object storage and quota               | apps/api                | M0-07, M1-13 | Sonnet | M    |
| M3-10 | Attachment UI                                                     | apps/web                | M3-08, M3-09 | Sonnet | M    |
| M3-11 | Currency name and symbol seed list                                | packages/schema         | M0-03        | Haiku  | S    |
| M3-12 | Property tests for conversion and rounding across currencies      | packages/core           | M3-03        | Sonnet | M    |
| M3-13 | Playwright test: two offline devices, conflict, reconnect         | tests/e2e               | M3-07        | Sonnet | L    |
| M3-14 | Security review of upload, SSE, quota, rate adapter               | repo                    | M3-06, M3-09 | Opus   | M    |

### 3.5 M4 Switch and settle

| Unit  | Work unit                                                              | Package or app                  | Depends on   | Model  | Size |
| ----- | ---------------------------------------------------------------------- | ------------------------------- | ------------ | ------ | ---- |
| M4-01 | Payment handle model and link builders (D22)                           | packages/core                   | M1-05        | Sonnet | M    |
| M4-02 | Pay screen and "Mark as paid?" prompt with editable amount             | apps/web                        | M4-01, M1-10 | Sonnet | M    |
| M4-03 | Payment link fixtures and contract tests per provider                  | packages/core                   | M4-01        | Haiku  | S    |
| M4-04 | CSV export                                                             | apps/web                        | M1-05        | Sonnet | S    |
| M4-05 | PDF export                                                             | apps/web                        | M1-05        | Sonnet | M    |
| M4-06 | JSON full export and re-import                                         | apps/web, packages/schema       | M0-04        | Sonnet | M    |
| M4-07 | Splitwise CSV parser                                                   | packages/core                   | M0-03        | Sonnet | M    |
| M4-08 | Splitwise mapping to events with balance check                         | packages/core                   | M4-07        | Opus   | L    |
| M4-09 | Import wizard with preview                                             | apps/web                        | M4-08        | Sonnet | M    |
| M4-10 | Group delete and inactive group retention job with warning banner (O3) | apps/api, apps/worker, apps/web | M1-01        | Opus   | M    |
| M4-11 | Tests: import balances equal source balances                           | packages/core                   | M4-08        | Sonnet | M    |
| M4-12 | Playwright test: export, import, delete                                | tests/e2e                       | M4-09, M4-10 | Sonnet | M    |
| M4-13 | Security review of import parsing and deletion                         | repo                            | M4-08, M4-10 | Opus   | M    |
| M4-14 | Splitwise sample export fixtures                                       | tests/fixtures                  | M4-07        | Haiku  | S    |

### 3.6 M5 Smart

| Unit  | Work unit                                                                                  | Package or app                 | Depends on   | Model  | Size |
| ----- | ------------------------------------------------------------------------------------------ | ------------------------------ | ------------ | ------ | ---- |
| M5-01 | Scan job endpoints, status polling, and local runtime adapter (OpenAI-compatible API, D20) | apps/api                       | M0-12, M1-13 | Sonnet | L    |
| M5-02 | Zod output schema and prompt for items, tax, tip, total                                    | packages/schema, apps/api      | M5-01        | Sonnet | M    |
| M5-03 | GPU budget: per-group scan quota, queue length, job timeout                                | apps/api                       | M5-01        | Sonnet | M    |
| M5-04 | Tax and tip in proportion to assigned items (D21)                                          | packages/core                  | M1-04        | Opus   | M    |
| M5-05 | Assignment events for tap-to-assign                                                        | packages/core, packages/schema | M1-04        | Opus   | L    |
| M5-06 | Scan capture, progress, and review screen                                                  | apps/web                       | M5-02        | Sonnet | L    |
| M5-07 | Tap-to-assign screen with live update (any member for any member)                          | apps/web                       | M5-05, M3-06 | Sonnet | L    |
| M5-08 | Property tests: assignments, tax, tip sum to total                                         | packages/core                  | M5-04, M5-05 | Sonnet | M    |
| M5-09 | Synthetic receipt fixtures with expected JSON                                              | tests/fixtures                 | M5-02        | Haiku  | S    |
| M5-10 | Model evaluation on a set of real receipts, select model (O10)                             | tests/eval                     | M5-09, M5-01 | Sonnet | M    |
| M5-11 | Quota and queue messages, scan-off state (hidden button)                                   | apps/web                       | M5-06        | Sonnet | S    |
| M5-12 | Playwright test: mock scan, assign, settle                                                 | tests/e2e                      | M5-07, M5-11 | Sonnet | M    |
| M5-13 | Security review of image upload, prompt injection, GPU exhaustion, no image retention      | repo                           | M5-01        | Opus   | M    |
| M5-14 | Release check: third-party request audit and doc text lint                                 | tools/ci                       | M5-12        | Haiku  | S    |
| M5-15 | Optional GPU compose file `compose.scan.yaml` and `config/scan.env`                        | deploy                         | M0-07        | Haiku  | S    |

Status on 2026-12-05: M5 is closed. All units are done and verified. M5-13 found 1 High and 1 Medium finding, and the fix round closed them. M5-16 (on-device reader, D33) was added later and is done. The scan overlay and the model choice (O10) were never run on a GPU.

### 3.7 Redesign (navfolio direction, D42)

The owner approved a visual redesign from a design canvas mockup. Phase 1 changes the theme only. Phase 2 changes behaviour, one unit and one commit each, after phase 1 is green.

| Unit  | Work unit                                                                                      | Package or app      | Depends on   | Model | Size |
| ----- | ---------------------------------------------------------------------------------------------- | ------------------- | ------------ | ----- | ---- |
| UI-01 | Colour tokens, light and dark, and a contrast test of the token pairs                          | apps/web            | none         | Opus  | S    |
| UI-02 | Self-hosted Maple Mono and Inter (woff2 subsets, licences, precache), font stacks for RTL      | apps/web            | none         | Opus  | S    |
| UI-03 | Shell and shared components: header pill, floating tab bar, pills, radius rule, focus, lists   | apps/web            | UI-01, UI-02 | Opus  | M    |
| UI-04 | Checks, screenshots (`pnpm screenshots`), compare with the mockup at 390 and 1280, both themes | apps/web, tests/e2e | UI-03        | Opus  | S    |
| UI-05 | Add expense and Settle up as full-screen sheets: no tab bar, action pinned in a footer         | apps/web            | UI-04        | Opus  | M    |
| UI-06 | Sync pill only when not synced                                                                 | apps/web            | UI-04        | Opus  | S    |
| UI-07 | Balances on a phone: no stats row; Settle up hidden when nothing is owed                       | apps/web            | UI-04        | Opus  | S    |
| UI-08 | Whole rows are the tap target, with a chevron; no separate Pay or Edit buttons                 | apps/web            | UI-07        | Opus  | M    |
| UI-09 | Split: an inline amount field per share; an Equal, Shares, Exact switch                        | apps/web            | UI-05        | Opus  | L    |
| UI-10 | Invite link pill copies on tap, with a copy icon and a "Link copied" status                    | apps/web            | UI-04        | Opus  | S    |
| UI-11 | Member screen: balance with that person, transfer card, shared expenses, group note            | apps/web            | UI-08        | Opus  | M    |
| UI-12 | Summary heatmap: days as buttons with labels, a readout line, a less-to-more legend            | apps/web            | UI-04        | Opus  | M    |

Status on 2026-12-13: UI-01 to UI-06 and UI-08 to UI-12 are done on the branch `claude/navfolio-redesign`, not merged. UI-06 follows the owner's later choice (D49): no pill when synced. UI-07 needed no change: Balances has no stats row, and Settle up already hides when nothing is owed. UI-09 follows D50: the editors offer Equal, Shares, and Exact, and the data model keeps five methods. The fonts are Maple Mono v7.9 with frozen features and an italic for emphasis (D48).

## 4. Parallel work and critical path in M0 and M1

Dashed boxes show units that run in parallel. The red path is the critical path.

```mermaid
flowchart LR
    subgraph M0["M0 Foundation"]
        A01["M0-01 workspace"]
        A02["M0-02 lint config"]
        A03["M0-03 money type"]
        A04["M0-04 event schemas"]
        A05["M0-05 projection engine"]
        A06["M0-06 Drizzle schema"]
        A07["M0-07 Compose files"]
        A08["M0-08 CI pipeline"]
        A09["M0-09 third-party check"]
        A10["M0-10 fast-check harness"]
        A11["M0-11 doc lint"]
        A12["M0-12 API skeleton"]
    end
    subgraph M1["M1 Core"]
        B01["M1-01 group and token"]
        B02["M1-02 sync endpoints"]
        B03["M1-03 split methods"]
        B04["M1-04 item split"]
        B05["M1-05 balances and simplify"]
        B06["M1-06 property tests"]
        B07["M1-07 web shell"]
        B08["M1-08 join flow"]
        B09["M1-09 expense form"]
        B10["M1-10 balances screen"]
        B11["M1-11 activity log"]
        B12["M1-12 client outbox"]
        B13["M1-13 CSP and limits"]
        B14["M1-14 offline test"]
        B15["M1-15 security review"]
    end
    A01 --> A02 & A03 & A04 & A07 & A11 & A12
    A02 --> A08
    A08 --> A09
    A03 --> A05 & A10
    A04 --> A05 & A06
    A06 --> B01
    A12 --> B01
    A05 --> B02 & B05
    B01 --> B02
    A03 --> B03
    B03 --> B04 & B05
    A10 --> B06
    B04 --> B06
    B05 --> B06
    A02 --> B07
    B01 --> B08
    B07 --> B08 & B09 & B10 & B11 & B12
    B03 --> B09
    B04 --> B09
    B05 --> B10
    B02 --> B11 & B12 & B13
    B09 --> B14
    B12 --> B14
    B12 --> B15
    B13 --> B15
    classDef crit fill:#ffd6d6,stroke:#c00,stroke-width:2px
    class A01,A04,A05,B02,B12,B14,B15 crit
```

| Path                         | Units                                           | Weeks                         |
| ---------------------------- | ----------------------------------------------- | ----------------------------- |
| Critical path                | M0-01, M0-04, M0-05, M1-02, M1-12, M1-14, M1-15 | About 7 of 8                  |
| Parallel lane A (core maths) | M0-03, M1-03, M1-04, M1-05, M1-06               | Runs beside the critical path |
| Parallel lane B (web)        | M1-07, M1-08, M1-09, M1-10, M1-11               | Starts after M0-02            |
| Parallel lane C (tooling)    | M0-07, M0-08, M0-09, M0-11                      | Finishes inside M0            |

## 5. Work units by agent model

Fable does not own units. Fable plans, assigns, reviews, and merges all 84 units.

```mermaid
pie showData title Work units by agent model
    "Opus" : 27
    "Sonnet" : 45
    "Haiku" : 12
```

| Phase | Opus | Sonnet | Haiku | Total |
| ----- | ---- | ------ | ----- | ----- |
| M0    | 4    | 3      | 5     | 12    |
| M1    | 7    | 8      | 0     | 15    |
| M2    | 5    | 8      | 1     | 14    |
| M3    | 5    | 8      | 1     | 14    |
| M4    | 3    | 9      | 2     | 14    |
| M5    | 3    | 9      | 3     | 15    |
| Total | 27   | 45     | 12    | 84    |

## 6. Orchestration loop

```mermaid
flowchart TD
    P["Fable plans the unit and its tests"] --> M["Fable assigns the model (section 8)"]
    M --> B["Agent creates a branch and implements"]
    B --> T["CI runs lint, types, unit, property, e2e tests"]
    T --> OK{"Tests pass?"}
    OK -- "no" --> B
    OK -- "yes" --> MC{"Money, data, or security unit?"}
    MC -- "yes" --> R["Opus or Fable reviews the diff"]
    MC -- "no" --> D["Fable checks the definition of done"]
    R --> RV{"Review approved?"}
    RV -- "no" --> B
    RV -- "yes" --> D
    D --> G{"All done criteria met?"}
    G -- "no" --> B
    G -- "yes" --> MG["Fable merges to main"]
    MG --> N["Fable picks the next unit"]
    N --> P
```

## 7. Definition of done

Every unit meets the rows that apply to it.

| Check                         | Applies to                                                  | How we check                                                                           |
| ----------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Unit tests pass               | All code units                                              | Vitest in CI                                                                           |
| Property tests for money code | Anything that splits, rounds, converts, sums, or simplifies | fast-check. Shares sum to total. Balances sum to zero.                                 |
| Offline test                  | Any screen or sync change                                   | Playwright with the network off, then on                                               |
| Accessibility check           | Any screen                                                  | Keyboard path works. Labels exist. Contrast meets WCAG AA. Automated axe check passes. |
| No third-party requests       | All web changes                                             | CI check from M0-09 fails on any other origin                                          |
| CSP unchanged or tightened    | All web and API changes                                     | CI compares the policy to the stored policy                                            |
| Security review               | Phases M1, M3, M4, M5                                       | Opus review unit closed with no open high finding                                      |
| Docs and diagram updated      | All units                                                   | The matching file in `docs/` changes. Doc lint passes.                                 |
| Review                        | Money, data, security units                                 | Opus or Fable approves                                                                 |

## 8. Risks

| ID  | Risk                                                | Probability | Impact | Mitigation                                                                                                                                                  |
| --- | --------------------------------------------------- | ----------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | Group link leak                                     | Medium      | High   | 128-bit token. Server keeps only the hash. PIN and link rotation (M2-14). `Referrer-Policy: no-referrer`. The log shows who did what.                       |
| R2  | Sync conflicts                                      | High        | Medium | Last writer wins. The log keeps both versions. The UI shows a notice. Two-device Playwright test (M3-13).                                                   |
| R3  | Rate provider outage                                | Medium      | Low    | Cached rate marked provisional. Second provider (O5). Manual rate always possible.                                                                          |
| R4  | GPU capacity and scan accuracy of local model       | Medium      | High   | Quota per group. Queue limit and job timeout. One job at a time on the GPU. Model test on real receipts (O10). Mandatory review. Manual entry always works. |
| R5  | Abuse without accounts                              | High        | Medium | Rate limits and storage quota per group (D25). Upload size limits. Retention rule (O3).                                                                     |
| R6  | iOS PWA storage eviction and background sync limits | High        | High   | Server holds the full log. Ask for persistent storage. Sync on open and on focus. Do not rely on Background Sync. Show an export reminder.                  |
| R7  | Payment link format changes                         | Medium      | Low    | One builder module. Contract tests with fixtures (M4-03). Fallback: copy handle and amount.                                                                 |
| R8  | Splitwise export format changes                     | Medium      | Medium | Tolerant header detection. Fixtures for each known format. Preview with balance check before import. JSON path always works.                                |

```mermaid
quadrantChart
    title Risk map
    x-axis "Low probability" --> "High probability"
    y-axis "Low impact" --> "High impact"
    quadrant-1 "Act first"
    quadrant-2 "Watch closely"
    quadrant-3 "Accept"
    quadrant-4 "Reduce"
    R1: [0.45, 0.85]
    R2: [0.75, 0.55]
    R3: [0.5, 0.25]
    R4: [0.5, 0.8]
    R5: [0.8, 0.5]
    R6: [0.8, 0.85]
    R7: [0.5, 0.2]
    R8: [0.5, 0.45]
```

## 9. Open decisions

The text of the decisions lives in `docs/00-decisions.md` section 5. This table sets the deadline for each.

| #   | Topic                           | Close by end of            | Reason for the deadline                                                          |
| --- | ------------------------------- | -------------------------- | -------------------------------------------------------------------------------- |
| O1  | Licence                         | M0                         | The first public commit needs a licence file.                                    |
| O2  | Funding without ads or paywalls | M4                         | Closed. The local scan has no cost for each scan. Donations fund the project.    |
| O3  | Inactive group retention        | M3                         | M4-10 builds the job. The privacy statement needs the number.                    |
| O4  | End-to-end encryption           | M1                         | M2 recurring bills run on the server. M5 scan reads images on the server.        |
| O5  | Second rate provider            | M3 (before M3-02 starts)   | M3-02 needs the choice.                                                          |
| O6  | Frontend framework              | M0                         | M1-07 builds the web shell.                                                      |
| O8  | External vision provider        | Closed                     | No. The scan uses a local GPU (D20).                                             |
| O10 | Local vision model and runtime  | M5 (before M5-02 is final) | M5-10 tests models on real receipts. The prompt and schema depend on the result. |

## 10. Agent model rule for work units

| Model  | Use for                                 | Examples                                                                              |
| ------ | --------------------------------------- | ------------------------------------------------------------------------------------- |
| Fable  | Orchestration, decisions, final review  | Plans, merges, conflict resolution between units                                      |
| Opus   | Work where an error costs money or data | `packages/core` algorithms, sync and conflict logic, security review, data migrations |
| Sonnet | Standard feature work                   | UI screens, API endpoints, importers, exporters, tests                                |
| Haiku  | Mechanical work                         | Scaffolding, config files, fixtures, category lists, diagram lint, text checks        |
