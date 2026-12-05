# Orchestrator handoff

This file lets a new orchestrator continue the work with no other context. Read it first. Then read `docs/00-decisions.md` (source of truth) and `claude/build-plan.md` (all units). Humans read `docs/README.md`.

Last update: 2026-12-05, docs tidy, README, custom categories and budgets verified. No agent is in flight.

## 1. Where the work is

```mermaid
flowchart LR
    M0["M0 Foundations<br/>done"] --> M1["M1 Core<br/>done"]
    M1 --> M2["M2 Household<br/>done"]
    M2 --> M3["M3 Travel<br/>done"]
    M3 --> M4["M4 Switch and settle<br/>done"]
    M4 --> M5["M5 Receipt scan<br/>done"]
```

| Item                           | Value                                                                                                                       |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| Repository                     | `altirix/balance`                                                                                                           |
| Branch                         | `claude/gracious-maxwell-j75nzc` (push here only)                                                                           |
| Pull request                   | None. Open one only when the owner asks.                                                                                    |
| GitHub CI                      | Never run. All checks ran in the cloud container only.                                                                      |
| Standing orders from the owner | Finish M2, M3, M4 with many agents and no input: all done. The owner then said to continue with M5. Continue without input. |

## 2. Unit status

M2, M3, M4, and M5 are closed. The PIN review (`docs/reviews/m2-pin-review.md`) has no open finding. The M3 review (`docs/reviews/m3-security-review.md`) has no open High or Medium finding. S7 and S9 are fixed too. The M4 review (`docs/reviews/m4-security-review.md`) has its High and Medium findings fixed; T17 has a look-alike name warning, T4 and T16 are accepted.

### M3 Travel

All units are done and verified, except M3-02 (second rate provider), which waits for decision O5.

### M4 Switch and settle

| Unit                       | Work                                                                                                        | Model  | State                                                                                        | What to do                                                                              |
| -------------------------- | ----------------------------------------------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| M4-01, M4-03, M4-02        | Payment handles, link builders, fixtures, pay screen                                                        | Sonnet | Done, verified. Link formats and currency lists were not checked against the live providers. | Check before release                                                                    |
| M4-07, M4-14, M4-08, M4-11 | Splitwise parser, fixtures, mapping to events, balance tests                                                | Opus   | Done, verified                                                                               | Nothing                                                                                 |
| M4-04, M4-05, M4-06        | CSV export, print view for PDF (D32), JSON export and restore                                               | Sonnet | Done, verified                                                                               | Nothing                                                                                 |
| M4-10                      | Group delete, tombstone, retention job, warning banner                                                      | Opus   | Done, verified                                                                               | Nothing                                                                                 |
| M4-09                      | Import wizard with preview, resume, and undo, for Splitwise and Settle Up files                             | Sonnet | Done, verified                                                                               | Nothing                                                                                 |
| M4-09b                     | Server rules: import batch over several pushes; server check of provider rates (closes S3 of the M3 review) | Opus   | Done, verified                                                                               | Nothing                                                                                 |
| M4-15                      | Settle Up CSV import in core. The owner asked for it.                                                       | Opus   | Done, verified by tests. The file format is NOT confirmed against a real export.             | Get a sample export from the owner and test it                                          |
| DOC-09                     | `docs/02-architecture.md`: the application as built, settled against the code. The owner asked for it.      | Sonnet | Done                                                                                         | Keep it current with each unit                                                          |
| M4-12                      | Playwright: export, import, delete (spec 25), Settle Up import (spec 26)                                    | Sonnet | Done, verified                                                                               | Nothing                                                                                 |
| DEPLOY                     | `deploy/Dockerfile` (api, worker, web), compose services, migrate service; layering lint and test           | Sonnet | Written. NEVER built or run: the work container has no Docker daemon.                        | Build and start once on a machine with Docker. Fix what breaks. See `deploy/README.md`. |
| M4-13                      | Security review of M4 and its fix round                                                                     | Opus   | Done, verified. T14 and T15 (Caddy, compose) are fixed but never run.                        | Check on first deploy                                                                   |

### M5 Smart (receipt scan)

Decision O10 follows its recommendation: Ollama with an OpenAI-compatible API on the operator's GPU, model set in `config/scan.env`. The work container has no GPU, so no real model was run.

| Unit                                     | Work                                                                                                                                                                                | Model           | State                                                                                                                                     | What to do                                                                                                                    |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| M5-04, M5-05, M5-08                      | Tax, tip, service, and discount in proportion; `expense.items_assigned` event for tap-to-assign; open receipts; property tests                                                      | Opus            | Done, verified                                                                                                                            | Nothing                                                                                                                       |
| M5-01, M5-02, M5-03, M5-09, M5-10, M5-15 | Scan job routes, runtime adapter, output schema and prompt, GPU budget, fixtures, evaluation harness (`tests/eval`), `deploy/compose.scan.yaml`                                     | Sonnet          | Done, verified against a fake runtime. NEVER run against a model, a GPU, or Ollama. The model tag in the example config is not confirmed. | Run the evaluation on the operator's GPU and choose the model                                                                 |
| M5-06, M5-11, M5-12                      | Scan capture, progress, review screen, failure messages, Playwright with a fake scan runtime (spec 27)                                                                              | Sonnet          | Done, verified                                                                                                                            | Nothing                                                                                                                       |
| M5-07                                    | Tap-to-assign screen with live update, open receipt badge, activity sessions (spec 28)                                                                                              | Sonnet          | Done, verified                                                                                                                            | Nothing                                                                                                                       |
| M5-16                                    | On-device receipt reading (D33): OCR engine in the browser from the app's own origin, English only; text parser in core (`packages/core/src/receipt/text`). The owner asked for it. | Opus and Sonnet | Done, verified on a drawn receipt in the test browser (spec 29). NOT tested on real phone photos.                                         | Try real receipts. Add languages as one table file each.                                                                      |
| M5-13                                    | Security review: image upload, prompt injection, GPU exhaustion, no image retention                                                                                                 | Opus            | Done                                                                                                                                      | Report: `docs/reviews/m5-security-review.md`. 1 High (U1), 1 Medium (U2), 7 Low, 5 Info. All fixed; U13 and U14 are accepted. |
| M5-14                                    | Release check: privacy guard tests in `tools/ci`, schema field test, release wording lint in `tools/docs`                                                                           | Sonnet          | Done, verified                                                                                                                            | Nothing                                                                                                                       |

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

| Gap          | Detail                                                                                                                                    |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Worker image | The images exist (`deploy/Dockerfile`, targets `api`, `worker`, `web`), but they were never built or run. No Docker daemon was available. |

## 3. Rules for the orchestrator

| Rule                   | Detail                                                                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Model per unit         | Opus: money, sync, security. Sonnet: screens, endpoints, tests. Haiku: seed lists, config, mechanical work. The roadmap names the model for each unit. |
| Agents do not commit   | The orchestrator verifies and commits each unit.                                                                                                       |
| Parallel agents        | Give each agent its own directories. Name the files that other agents edit. Put two units in one agent when both change the same module.               |
| Shared web files       | `routes`, `en.ts`, settings, navigation: small additive edits only. New strings go in a new `en.<area>.ts` file.                                       |
| Commits                | One verified commit per unit. Snapshot commits must say "Save work in progress" and "Not verified".                                                    |
| Commit trailer         | One `Co-Authored-By` line. No session links in commits, code, comments, or pull requests.                                                              |
| Docs                   | Simple English. Tables and diagrams before prose. `pnpm --filter @balance/tools-docs lint:docs` must pass.                                             |
| Docs and code disagree | `docs/00-decisions.md` wins. Fix the other doc in the same commit.                                                                                     |
| Money                  | Integer minor units. No floats. Largest remainder with `allocate`.                                                                                     |
| Config                 | Limits in `packages/schema/src/limits.ts` and `config/limits.json`. Nothing inlined.                                                                   |
| Web security           | Strict CSP. No inline style attributes. No third-party request. No new chart or UI library.                                                            |
| End of a milestone     | Full check set, a security review by Opus for security units, then the next milestone.                                                                 |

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

| Fact                | Detail                                                                                                                            |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Last full green run | 2026-12-05: 3402 unit tests in 245 files; 42 of 42 end-to-end with `--workers=1`.                                                 |
| One package         | `pnpm vitest run --project @balance/core` (also `schema`, `api`, `web`).                                                          |
| Timing tests        | `packages/core/test/projection/fold-performance.test.ts` can fail when many agents run. Run it alone before you call it a defect. |
| Machine load        | More than four agents at once make PGlite tests time out. Run suites when agents are idle, or add `--hookTimeout=60000`.          |
| Playwright          | Chromium is installed in the container. Do not run `playwright install` there.                                                    |

## 5. After M4

M5 (receipt scan) is closed. No milestone is planned after it. Ask the owner what comes next: the open items in section 6 are the candidates.

## 6. Open items

| Item                              | Detail                                                                                                                                                                                                                                                                                                                                       | Owner                               |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| PIN choices to confirm            | PIN is 6 to 12 digits (D03 fixed no format). The hash is scrypt from `node:crypto`, not Argon2id, to avoid a new dependency. PIN and link changes are not in the activity log, because no event type exists.                                                                                                                                 | Product owner                       |
| Equal split bills and new members | A recurring bill with an equal split keeps its member list. A member who joins later is not added to future runs. Decide: fixed list, or all active members on the run date.                                                                                                                                                                 | Product owner                       |
| Restore other version             | It brings back the whole other version, so it also undoes fields that the winner changed. The dialog lists every field.                                                                                                                                                                                                                      | Product owner                       |
| Old date while online             | The expense form uses the nearest cached rate as provisional. The rate hook confirms it after the save.                                                                                                                                                                                                                                      | Accepted                            |
| Import batches                    | Done in M4 wave 2: several pushes, `import.committed` last, core rules and caps (`docs/03-data-model.md` section 5b). Abandoned batches stay stored and count in the quota: the log is immutable, so they are capped, not removed. The activity log and the JSON export still read raw batch events: see the web items of the wave 2 report. | Web, M4-09                          |
| Scan on one API process           | Scan jobs and quotas live in the memory of one API process. Several processes need sticky routing. A restart loses jobs.                                                                                                                                                                                                                     | Operator note                       |
| D21 wording                       | "Each item needs a member before save" is built as "before it counts": a receipt with open items is stored and adds 0 to balances.                                                                                                                                                                                                           | Product owner                       |
| Scan runtime image                | `deploy/compose.scan.yaml` pins `ollama/ollama:0.12.6`. The tag was not checked against the registry and the digest is not pinned. Check both at the first deploy.                                                                                                                                                                           | Open                                |
| Stream cap per address            | `stream.maxPerIpPerGroup` is 4. More than 4 devices of one group behind one shared address get 429 on the stream and pull on a timer. Stream caps key IPv6 by /56.                                                                                                                                                                           | Operator note                       |
| Archive a member                  | A member can be archived with a balance that is not 0: the confirm step warns only. "You cannot archive yourself" is a rule of the screen, not of core.                                                                                                                                                                                      | Product owner                       |
| Outlier and look-alike limits     | A receipt with one line gets no outlier warning. Members added by hand get no look-alike check.                                                                                                                                                                                                                                              | Accepted                            |
| First deploy                      | `deploy/README.md` has a 13-step "First deploy checklist". No step was run by the project.                                                                                                                                                                                                                                                   | Owner                               |
| Bundle size                       | First load is 923 kB (282 kB gzip) after route splitting. Lazy chunks are in the precache and are also fetched when the page is idle. A smaller first load needs lazy loading of screens now in it.                                                                                                                                          | Later                               |
| Staged photos before the U5 fix   | A batch that already holds staged `attachment.added` events can still commit them. No such data exists in a new deploy.                                                                                                                                                                                                                      | Accepted                            |
| Real receipts                     | The on-device reader and the parser were tested on drawn and synthetic receipts only. The shop name merge seen in the test is fixed.                                                                                                                                                                                                         | Owner: try real receipts            |
| Instance caps                     | Events and files now have separate 10 GiB caps. Set both below the disk size.                                                                                                                                                                                                                                                                | Operator note                       |
| Rate band                         | A real currency move of more than 1.5 times in a day is refused until the operator raises `rateFetch.maxDailyMoveFactor`.                                                                                                                                                                                                                    | Operator note                       |
| MinIO app user                    | The `minio-init` compose step was never run. Its commands assume a 2023 or later image.                                                                                                                                                                                                                                                      | First deploy                        |
| First real deploy                 | The images, the compose stack, and the Caddy config were never built, run, or loaded. The MinIO image tag is not confirmed. Check: https redirect, certificate issue, `/healthz`, migrations, worker start.                                                                                                                                  | Operator, first                     |
| Import batch size                 | One import batch holds at most 32 MiB of counted event data and 10,200 events. A larger file must be split.                                                                                                                                                                                                                                  | Product owner                       |
| Batch checks at arrival           | Batch events are checked at commit, not at arrival. Budgets and a memo bound the cost (T1). A staged view per open batch would remove the root cause.                                                                                                                                                                                        | Later, Opus                         |
| Refused commit memo               | It lives in each API process and is lost on restart. The budgets still hold.                                                                                                                                                                                                                                                                 | Accepted                            |
| Settle Up format                  | Built from a recalled column list. Decimal commas are refused.                                                                                                                                                                                                                                                                               | Owner: sample export                |
| Restore on another server         | A JSON restore with provider rates fails where the server has no rate history for those dates. Fix: a larger worker `backfillDays`.                                                                                                                                                                                                          | Operator note                       |
| Abandoned imports                 | Events of a cancelled import stay in the log and count toward the quota.                                                                                                                                                                                                                                                                     | Accepted                            |
| Check set and memory              | Running `pnpm test` and Playwright together got the container killed. Run suites one at a time.                                                                                                                                                                                                                                              | Orchestrator                        |
| Import limits                     | English Splitwise exports only. A row where a member paid only for self is skipped. With several payers the paid lines can differ from Splitwise; balances are exact.                                                                                                                                                                        | Product owner                       |
| JSON export and photos            | Photos are not exported or restored. After a restore, worker posts show the creator as author.                                                                                                                                                                                                                                               | Product owner                       |
| Payment providers                 | No UPI (needs a schema change). Revolut link format and currency lists need a live check.                                                                                                                                                                                                                                                    | Before release                      |
| Tombstone                         | A deleted group leaves two hashes with no expiry.                                                                                                                                                                                                                                                                                            | Product owner                       |
| Unsent changes on delete          | A device that was offline loses its unsent changes without a count when the group is deleted.                                                                                                                                                                                                                                                | Accepted                            |
| Worker env change                 | The worker now needs `OBJECT_STORAGE_*` keys, or both `ATTACHMENT_GC_ENABLED=false` and `GROUP_RETENTION_ENABLED=false`.                                                                                                                                                                                                                     | Operator note in `deploy/README.md` |
| F9                                | CI actions are pinned by tag, not by commit: GitHub refused access to the action repositories from the work session. The MinIO image has a tag and no digest. Dependabot is set up.                                                                                                                                                          | Pin by hand, see `deploy/README.md` |
| Loader-owned draft                | A push copies maps for about 110 ms at 100,000 entities.                                                                                                                                                                                                                                                                                     | Later, performance                  |
| Service worker                    | First load is not controlled (`clientsClaim: false`).                                                                                                                                                                                                                                                                                        | Decide in M3                        |
| Wording                           | The activity log says "recorded a payment". The glossary says "settlement".                                                                                                                                                                                                                                                                  | Product owner                       |
| O5                                | Second rate provider.                                                                                                                                                                                                                                                                                                                        | Product owner, or M3-02             |
| O10                               | Local model for receipt scan.                                                                                                                                                                                                                                                                                                                | M5                                  |
| Caddy                             | `config/Caddyfile` was never run. No Caddy binary in the container.                                                                                                                                                                                                                                                                          | First deploy                        |
| Interval and count                | Recurrence supports them in core only. They are not in the event schema.                                                                                                                                                                                                                                                                     | Product owner                       |

## 7. Where things are

| Need                              | Place                                                                                                                                              |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Decisions D01 to D33, O1 to O10   | `docs/00-decisions.md`                                                                                                                             |
| Events and invariants             | `docs/03-data-model.md`, `packages/schema/src/events`                                                                                              |
| Pure logic                        | `packages/core/src`: `money`, `split`, `projection`, `balance`, `simplify`, `roster`, `recurrence`, `preset`, `summary`, `fx`, `payment`, `import` |
| API                               | `apps/api/src`: `routes`, `auth`, `security`, `db`, `sync`, `attachments`, `storage`                                                               |
| Web                               | `apps/web/src`: `screens`, `features`, `sync`, `group`, `i18n`, `styles`                                                                           |
| End-to-end harness                | `tests/e2e` (real API on PGlite, real security headers)                                                                                            |
| Security review and fix round     | `docs/reviews/m1-security-review.md`                                                                                                               |
| Operator guide                    | `deploy/README.md`                                                                                                                                 |
| Application architecture as built | `docs/02-architecture.md`                                                                                                                          |
