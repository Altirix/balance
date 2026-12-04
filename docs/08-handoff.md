# 08 Orchestrator handoff

This file lets a new orchestrator continue the work with no other context. Read it first. Then read `00-decisions.md` (source of truth) and `06-roadmap.md` (all units).

Last update: 2026-12-04, during M2 wave 2.

## 1. Where the work is

```mermaid
flowchart LR
    M0["M0 Foundations<br/>done"] --> M1["M1 Core<br/>done"]
    M1 --> M2["M2 Household<br/>in progress"]
    M2 --> M3["M3 Travel<br/>next"]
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

## 2. Unit status for M2

| Unit | Work | Model | State | What to do |
|---|---|---|---|---|
| M2-01 | Roster module | Opus | Done, verified | Nothing |
| M2-02 | Rollback planner | Opus | Done, verified | Nothing |
| M2-03 | Recurrence maths | Opus | Done, verified | Nothing |
| M2-05 | Preset model | Sonnet | Done, verified | Nothing |
| M2-10 | Category seed list | Haiku | Done, verified | See the category gap in section 6 |
| M2-04 | Recurring worker, `apps/worker` | Opus | Done, verified | Nothing |
| M2-06, M2-09 | Members screen, preset screens | Sonnet | Done, verified | Nothing |
| M2-07 | Undo action in the activity log | Sonnet | Done, verified | Nothing |
| M2-11 | Summary screen, `packages/core/src/summary` | Sonnet | Done, verified | Nothing |
| M2-14 | Group PIN, link rotation, leave group on this device | Opus | Built and verified. Review found no High finding. A fix round for R1 to R9 is in flight (Opus). | Verify the fix round. Findings are in section 2a. |
| M2-08 | Recurring bill screens | Sonnet | Done. 323 web tests and 13 of 13 end-to-end by the agent. Full check at close-out. | Re-run the full check set |
| M2-12 | Property tests: roster, recurrence, rollback | Sonnet | Done, verified. No defect found. | Nothing |
| M2-13 | Playwright: rollback (spec 10), recurring catch-up (spec 13) | Sonnet | Done, same state as M2-08 | Re-run the full check set |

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

| In flight unit | Files to look at | Goal check |
|---|---|---|

## 2a. PIN review findings to fix (M2-14)

| ID | Severity | Finding | Fix |
|---|---|---|---|
| R1 | Medium | Unlock with the right PIN has no rate limit. Unlimited scrypt runs. | A budget for every PIN check that is never given back. A cap on concurrent hashes. |
| R2 | Medium | A push in flight still stores events after a rotation or PIN change. | Check the token and grant again inside the append transaction. Request timeout of about 30 s. |
| R3 | Low | Limiter eviction can refill a used PIN budget. | PIN limiters never evict a used bucket. |
| R4 | Low | An unlock with another device ID replaces that device's grant. | Key grants by grant hash. |
| R5 | Low | The grant cap can be filled with made-up device IDs. | At the cap, drop the oldest grant. |
| R6 | Low | "Leave group" can leave attachments on the device. | Store `group_id` on attachments and blobs. Delete by group. |
| R7 to R9 | Info | Grant uniqueness scope, recovery race, sync lock row left behind. | See the review report in `docs/reviews/m2-14-pin-review.md` (written by the fix round). |

Known gaps from the worker unit:

| Gap | Detail |
|---|---|
| I13 in core | Only the server enforces I13. The core projection does not. |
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
| Last full green run | 2026-12-04, M2 before the fix round: 1337 unit tests, 12 of 12 end-to-end. |
| One package | `pnpm vitest run --project @balance/core` (also `schema`, `api`, `web`). |
| Timing tests | `packages/core/test/projection/fold-performance.test.ts` can fail when many agents run. Run it alone before you call it a defect. |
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
