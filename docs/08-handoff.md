# 08 Orchestrator handoff

This file lets a new orchestrator continue the work with no other context. Read it first. Then read `00-decisions.md` (source of truth) and `06-roadmap.md` (all units).

Last update: 2026-12-05, M4 waves 1 and 2 verified. The fix round for the M4 security review is running.

## 1. Where the work is

```mermaid
flowchart LR
    M0["M0 Foundations<br/>done"] --> M1["M1 Core<br/>done"]
    M1 --> M2["M2 Household<br/>done"]
    M2 --> M3["M3 Travel<br/>done"]
    M3 --> M4["M4 Switch and settle<br/>in progress"]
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

M2 and M3 are closed. The PIN review (`docs/reviews/m2-14-pin-review.md`) has no open finding. The M3 review (`docs/reviews/m3-14-security-review.md`) has no open High or Medium finding; its fix round table lists the open Low items.

### M3 Travel

All units are done and verified, except M3-02 (second rate provider), which waits for decision O5.

### M4 Switch and settle

| Unit | Work | Model | State | What to do |
|---|---|---|---|---|
| M4-01, M4-03, M4-02 | Payment handles, link builders, fixtures, pay screen | Sonnet | Done, verified. Link formats and currency lists were not checked against the live providers. | Check before release |
| M4-07, M4-14, M4-08, M4-11 | Splitwise parser, fixtures, mapping to events, balance tests | Opus | Done, verified | Nothing |
| M4-04, M4-05, M4-06 | CSV export, print view for PDF (D32), JSON export and restore | Sonnet | Done, verified | Nothing |
| M4-10 | Group delete, tombstone, retention job, warning banner | Opus | Done, verified | Nothing |
| M4-09 | Import wizard with preview, resume, and undo, for Splitwise and Settle Up files | Sonnet | Done, verified | Nothing |
| M4-09b | Server rules: import batch over several pushes; server check of provider rates (closes S3 of the M3 review) | Opus | Done, verified | Nothing |
| M4-15 | Settle Up CSV import in core. The owner asked for it. | Opus | Done, verified by tests. The file format is NOT confirmed against a real export. | Get a sample export from the owner and test it |
| DOC-09 | `docs/09-application-architecture.md`: the application as built. `02-architecture.md` settled against the code. The owner asked for it. | Sonnet | Done | Keep it current with each unit |
| M4-12 | Playwright: export, import, delete (spec 25), Settle Up import (spec 26) | Sonnet | Done, verified | Nothing |
| DEPLOY | `deploy/Dockerfile` (api, worker, web), compose services, migrate service; layering lint and test | Sonnet | Written. NEVER built or run: the work container has no Docker daemon. | Build and start once on a machine with Docker. Fix what breaks. See `deploy/README.md`. |
| M4-13 | Security review of M4 (`docs/reviews/m4-13-security-review.md`): 1 High (T1), 1 Medium (T2), 6 Low, 9 Info | Opus | Review done. Fix round in flight. | Verify the fixes. T1 must be fixed before M4 closes. |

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

Database migrations: 0000 to 0007 exist, in a clean order.

### Known gaps from M2

| Gap | Detail |
|---|---|
| Worker image | The images exist (`deploy/Dockerfile`, targets `api`, `worker`, `web`), but they were never built or run. No Docker daemon was available. |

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
| Last full green run | 2026-12-05, M4 wave 2: 2518 unit tests in 191 files, 34 of 34 end-to-end. |
| One package | `pnpm vitest run --project @balance/core` (also `schema`, `api`, `web`). |
| Timing tests | `packages/core/test/projection/fold-performance.test.ts` can fail when many agents run. Run it alone before you call it a defect. |
| Machine load | More than four agents at once make PGlite tests time out. Run suites when agents are idle, or add `--hookTimeout=60000`. |
| Playwright | Chromium is installed in the container. Do not run `playwright install` there. |

## 5. After M4

M5 is receipt scan on a local GPU (decision O10 is open). Read section 3.6 of `06-roadmap.md`. Ask the owner before M5 starts: the standing orders end at M4.

## 6. Open items

| Item | Detail | Owner |
|---|---|---|
| PIN choices to confirm | PIN is 6 to 12 digits (D03 fixed no format). The hash is scrypt from `node:crypto`, not Argon2id, to avoid a new dependency. PIN and link changes are not in the activity log, because no event type exists. | Product owner |
| Equal split bills and new members | A recurring bill with an equal split keeps its member list. A member who joins later is not added to future runs. Decide: fixed list, or all active members on the run date. | Product owner |
| Photo limits | The per-expense photo limit (5) is a web constant only. The server has no such limit. The client cannot read the group photo quota, so settings show no counter. | Small schema and API change |
| Restore other version | It brings back the whole other version, so it also undoes fields that the winner changed. The dialog lists every field. | Product owner |
| Old date while online | The expense form uses the nearest cached rate as provisional. The rate hook confirms it after the save. | Accepted |
| S2, S7, S9, S12, S13 | Open Low and Info findings of the M3 review: shared instance quota, stream caps, revocation delay with no LISTEN, rate plausibility band, MinIO root user in examples. | Any milestone |
| Import batches | Done in M4 wave 2: several pushes, `import.committed` last, core rules and caps (03 Data model 5b). Abandoned batches stay stored and count in the quota: the log is immutable, so they are capped, not removed. The activity log and the JSON export still read raw batch events: see the web items of the wave 2 report. | Web, M4-09 |
| First real deploy | The images and the compose stack were never built or run. The MinIO image tag is not confirmed. | Operator, first |
| Settle Up format | Built from a recalled column list. Decimal commas are refused. | Owner: sample export |
| Restore on another server | A JSON restore with provider rates fails where the server has no rate history for those dates. Fix: a larger worker `backfillDays`. | Operator note |
| Abandoned imports | Events of a cancelled import stay in the log and count toward the quota. | Accepted |
| Dead code | See the table at the end of `09-application-architecture.md` (unused Dexie projection stores and others). | Clean up, any milestone |
| Check set and memory | Running `pnpm test` and Playwright together got the container killed. Run suites one at a time. | Orchestrator |
| Import limits | English Splitwise exports only. A row where a member paid only for self is skipped. With several payers the paid lines can differ from Splitwise; balances are exact. | Product owner |
| JSON export and photos | Photos are not exported or restored. After a restore, worker posts show the creator as author. | Product owner |
| Payment providers | No UPI (needs a schema change). Revolut link format and currency lists need a live check. | Before release |
| Tombstone | A deleted group leaves two hashes with no expiry. | Product owner |
| Unsent changes on delete | A device that was offline loses its unsent changes without a count when the group is deleted. | Accepted |
| Worker env change | The worker now needs `OBJECT_STORAGE_*` keys, or both `ATTACHMENT_GC_ENABLED=false` and `GROUP_RETENTION_ENABLED=false`. | Operator note in `deploy/README.md` |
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
| Pure logic | `packages/core/src`: `money`, `split`, `projection`, `balance`, `simplify`, `roster`, `recurrence`, `preset`, `summary`, `fx`, `payment`, `import` |
| API | `apps/api/src`: `routes`, `auth`, `security`, `db`, `sync`, `attachments`, `storage` |
| Web | `apps/web/src`: `screens`, `features`, `sync`, `group`, `i18n`, `styles` |
| End-to-end harness | `tests/e2e` (real API on PGlite, real security headers) |
| Security review and fix round | `docs/reviews/m1-security-review.md` |
| Operator guide | `deploy/README.md` |
| Application architecture as built | `docs/09-application-architecture.md` |
