# 08 Orchestrator handoff

This file lets a new orchestrator continue the work with no other context. Read it first. Then read `00-decisions.md` (source of truth) and `06-roadmap.md` (all units).

Last update: 2026-12-04, M2 closed, M3 wave 1 running.

## 1. Where the work is

```mermaid
flowchart LR
    M0["M0 Foundations<br/>done"] --> M1["M1 Core<br/>done"]
    M1 --> M2["M2 Household<br/>done"]
    M2 --> M3["M3 Travel<br/>in progress"]
    M3 --> M4["M4 Switch and settle"]
    M4 --> M5["M5 Receipt scan"]
```

| Item | Value |
|---|---|
| Repository | `altirix/balance` |
| Branch | `claude/gracious-maxwell-j75nzc` (push here only) |
| Pull request | None. Open one only when the owner asks. |
| GitHub CI | Never run. All checks ran in the cloud container only. |
| Standing orders from the owner | Finish M2. Then M3. Then M4. Use many agents. Continue without input. |

## 2. Unit status

M2 is closed: all 14 units are done and verified. The PIN review (`docs/reviews/m2-14-pin-review.md`) has no open finding.

### M3 Travel

| Unit | Work | Model | State | What to do |
|---|---|---|---|---|
| M3-11 | Currency name and symbol list | Haiku | Done, verified | A human check of names and symbols before release |
| M3-08 | Image resize and metadata removal | Sonnet | Done, verified | Nothing |
| M3-03 | Conversion and rate lock, `packages/core/src/fx` | Opus | Done, verified. 975 core and schema tests. | Nothing |
| M3-06 | Pull cursor and Server-Sent Events | Opus | In flight | Verify or redo |
| M3-01 | Rate provider adapter (Frankfurter), `apps/worker`, `GET /v1/rates` | Sonnet | Built. Own tests pass. The full check set waits for M3-06 to finish. The live provider was NOT reached (the container proxy blocks it). | Run the full check set. Confirm the response shape on first deploy. |
| M3-09 | Attachment upload API | Sonnet | Built. Own tests pass. The full check set waits for M3-06 to finish. | Run the full check set |
| M3-04 | Provisional offline rates, settlement rate check, `rate_date`, I13 in core | Opus | Built. Own tests pass. The full check set waits for M3-06 to finish. | Run the full check set |
| M3-07 | Conflict resolution and notice | Opus | Not started | After M3-06. Much exists from M1. Confirm first. |
| M3-05 | Multi-currency UI | Sonnet | Not started | After M3-03 and M3-01. Show the plain code when `currencyByCode` finds no entry. |
| M3-10 | Attachment UI | Sonnet | Not started | After M3-09. Use `prepareImage`. |
| M3-02 | Second rate provider | Sonnet | Not started | Needs decision O5. If still open, pick one and record it. |
| M3-12 | Property tests for conversion | Sonnet | Not started | After M3-03 |
| M3-13 | Playwright: two offline devices, conflict, reconnect | Sonnet | Not started | After M3-07 |
| M3-14 | Security review: upload, SSE, quota, rate adapter | Opus | Not started | Last. Fix every High finding. |

### In flight means this

A new orchestrator cannot talk to the old agents. Their files are in the tree, in commits named "Save work in progress". These commits are **not verified**.

```mermaid
flowchart TD
    A["Unit is in flight"] --> B["Run the checks in section 4 on its files"]
    B --> C{"All pass and the unit goal is met?"}
    C -- "yes" --> D["Read the diff. Make a verified commit."]
    C -- "no" --> E["Start a new agent. Tell it to finish from the files in the tree."]
    E --> B
```

Database migrations: 0001 to 0004 exist. M3-01 and M3-09 each add one. Check `apps/api/drizzle/meta/_journal.json` for a clean order after both land.

### Known gaps from M2

| Gap | Detail |
|---|---|
| `activeDaysIn` | It lives in `apps/worker/src/roster.ts`. It fits better in core. |
| Worker image | The compose worker service has no image yet. |
| Worker posts | Devices see them only at the next pull, until M3-06. |

## 3. Rules for the orchestrator

| Rule | Detail |
|---|---|
| Model per unit | Opus: money, sync, security. Sonnet: screens, endpoints, tests. Haiku: seed lists, config, mechanical work. The roadmap names the model for each unit. |
| Agents do not commit | The orchestrator verifies and commits each unit. |
| Parallel agents | Give each agent its own directories. Name the files that other agents edit. Put two units in one agent when both change the same module. |
| Shared web files | `routes`, `en.ts`, settings, navigation: small additive edits only. New strings go in a new `en.<area>.ts` file. |
| Commits | One verified commit per unit. Snapshot commits must say "Save work in progress" and "Not verified". |
| Commit trailer | One `Co-Authored-By` line. No session links in commits, code, comments, or pull requests. |
| Docs | Simple English. Tables and diagrams before prose. `pnpm --filter @balance/tools-docs lint:docs` must pass. |
| Docs and code disagree | `00-decisions.md` wins. Fix the other doc in the same commit. |
| Money | Integer minor units. No floats. Largest remainder with `allocate`. |
| Config | Limits in `packages/schema/src/limits.ts` and `config/limits.json`. Nothing inlined. |
| Web security | Strict CSP. No inline style attributes. No third-party request. No new chart or UI library. |
| End of a milestone | Full check set, a security review by Opus for security units, then the next milestone. |

## 4. Check set

Run all of these before a verified commit for a milestone. Run the matching subset for one unit.

```bash
pnpm format:check
```

```bash
pnpm lint
```

```bash
pnpm typecheck
```

```bash
pnpm test
```

```bash
pnpm --filter @balance/tools-docs lint:docs
```

```bash
PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm --filter @balance/e2e test --trace off
```

| Fact | Detail |
|---|---|
| Last full green run | 2026-12-04, close of M2: 394 API, worker and schema tests, 349 web tests, 19 of 19 end-to-end. Core ran green before the M3-03 work started. |
| One package | `pnpm vitest run --project @balance/core` (also `schema`, `api`, `web`). |
| Timing tests | `packages/core/test/projection/fold-performance.test.ts` can fail when many agents run. Run it alone before you call it a defect. |
| Machine load | More than four agents at once make PGlite tests time out. Run suites when agents are idle, or add `--hookTimeout=60000`. |
| Playwright | Chromium is installed in the container. Do not run `playwright install` there. |

## 5. M3 plan

Start when M2 is closed.

| Wave | Units | Model | Note |
|---|---|---|---|
| 1 | M3-03 conversion and rate lock | Opus | Removes `CURRENCY_CONVERSION_UNSUPPORTED` from recurrence |
| 1 | M3-06 pull cursor and Server-Sent Events | Opus | Check what M1 already built for pull |
| 1 | M3-01 rate provider adapter (Frankfurter) | Sonnet | Lives in `apps/worker` |
| 1 | M3-09 attachment upload API | Sonnet | Object storage is MinIO in compose |
| 1 | M3-08 image resize and EXIF removal | Sonnet | Client side |
| 1 | M3-11 currency name and symbol list | Haiku | `packages/schema` |
| 2 | M3-04 provisional offline rates | Opus | After M3-03 |
| 2 | M3-07 conflict resolution and notice | Opus | After M3-06. Much exists from M1. Confirm first. |
| 2 | M3-05 multi-currency UI, M3-10 attachment UI | Sonnet | |
| 2 | M3-02 second rate provider | Sonnet | Needs decision O5. If still open, pick one and record it. |
| 3 | M3-12 property tests, M3-13 Playwright | Sonnet | |
| 3 | M3-14 security review | Opus | Fix every High finding before M3 closes |

## 6. Open items

| Item | Detail | Owner |
|---|---|---|
| PIN choices to confirm | PIN is 6 to 12 digits (D03 fixed no format). The hash is scrypt from `node:crypto`, not Argon2id, to avoid a new dependency. PIN and link changes are not in the activity log, because no event type exists. | Product owner |
| Equal split bills and new members | A recurring bill with an equal split keeps its member list. A member who joins later is not added to future runs. Decide: fixed list, or all active members on the run date. | Product owner |
| Recurring badge label | The "Recurring" mark in the expense list is hidden from screen readers. Add it to the row label. | Small web fix |
| F9 | Pin CI actions and container images by digest. | Any milestone |
| F12 | Privacy guards: email schema test, ad and analytics dependency lint. | Any milestone |
| Loader-owned draft | A push copies maps for about 110 ms at 100,000 entities. | Later, performance |
| Service worker | First load is not controlled (`clientsClaim: false`). | Decide in M3 |
| Wording | The activity log says "recorded a payment". The glossary says "settlement". | Product owner |
| O5 | Second rate provider. | Product owner, or M3-02 |
| O10 | Local model for receipt scan. | M5 |
| Caddy | `config/Caddyfile` was never run. No Caddy binary in the container. | First deploy |
| Interval and count | Recurrence supports them in core only. They are not in the event schema. | Product owner |

## 7. Where things are

| Need | Place |
|---|---|
| Decisions D01 to D31, O1 to O10 | `docs/00-decisions.md` |
| Events and invariants | `docs/03-data-model.md`, `packages/schema/src/events` |
| Pure logic | `packages/core/src`: `money`, `split`, `projection`, `balance`, `simplify`, `roster`, `recurrence`, `preset`, `summary` |
| API | `apps/api/src`: `routes`, `auth`, `security`, `db`, `sync` |
| Web | `apps/web/src`: `screens`, `features`, `sync`, `group`, `i18n`, `styles` |
| End-to-end harness | `tests/e2e` (real API on PGlite, real security headers) |
| Security review and fix round | `docs/reviews/m1-security-review.md` |
| Operator guide | `deploy/README.md` |
