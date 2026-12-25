# Required checks on main, and release tags

Commands for the repository owner (Fable review, area 6: DC-3 and DC-2). Agents cannot change the rulesets, so a person runs them, once, with the [GitHub CLI](https://cli.github.com/) signed in as an admin of `Altirix/balance`.

## 1. State on 2026-12-19 (read with `gh api`)

| Ruleset | Target | Rules |
|---|---|---|
| `no push to main` (id `29716697`) | branch `~DEFAULT_BRANCH` | `deletion`, `non_fast_forward`, `required_linear_history`, `pull_request` (0 approvals, squash or rebase) |
| Tag rulesets | none | `gh api "repos/Altirix/balance/rulesets?targets=tag"` returns `[]` |

No check is required. A red pull request merges like a green one.

## 2. How to run the commands

The changes these checks need are on main (pull request 295). Run each command from a checkout of main, at the repository root: the rule lists are JSON files in `claude/reviews/rulesets/`, so every command is one line and works the same in Windows cmd, PowerShell and bash. A `PUT` replaces the whole rule list of the ruleset, so each file repeats the rules the ruleset already has.

## 3. Required status checks on main

The four checks, by the name GitHub shows on a pull request. `integration_id` 15368 is GitHub Actions, so only a run of this repository's workflows can satisfy them, not a status that some other app posts.

| Check | Workflow | What it covers |
|---|---|---|
| `CI result` | CI (`ci.yml`) | Fails unless every job of CI passed or was skipped: `check`, `boards`, `audit`, the five `unit` parts, `coverage`, the six `e2e` parts. One name, so a renamed job or a new matrix part needs no ruleset change. |
| `postgres` | Database (`database.yml`) | Migrations on Postgres 17 and 19 and the major upgrade. Skipped (passed) when the pull request changes nothing it checks. |
| `mutation-changed` | Mutation (changed lines) (`mutation-changed.yml`) | Mutation tests of the changed money logic lines. Ends early (passed) when `packages/core` and the mutation setup are unchanged. |
| `analyze` | CodeQL (`codeql.yml`) | The CodeQL scan ran. Its findings are gated by the code scanning rule in step 2. |

"Require branches to be up to date before merging" stays off (`strict_required_status_checks_policy: false`): a pull request is not re-run each time main moves.

**Step 1: add the required checks.**

```bash
gh api -X PUT repos/Altirix/balance/rulesets/29716697 --input claude/reviews/rulesets/main-required-checks.json
```

**Step 2 (optional, after step 1 works): CodeQL findings block a merge.** The same list plus a `code_scanning` rule: a pull request with a new CodeQL error, or a new security alert of high or critical severity, cannot merge.

```bash
gh api -X PUT repos/Altirix/balance/rulesets/29716697 --input claude/reviews/rulesets/main-required-checks-codeql.json
```

**Check it.** The answer lists the six rules:

```bash
gh api repos/Altirix/balance/rulesets/29716697 --jq ".rules[].type"
```

**Rollback.** This puts the ruleset back as it was on 2026-12-19: no required check, no code scanning rule.

```bash
gh api -X PUT repos/Altirix/balance/rulesets/29716697 --input claude/reviews/rulesets/main-rollback.json
```

### What changes for pull requests

| Case | What to do |
|---|---|
| A red check that also fails on main | The `red-vs-main` job says whether it is unrelated. It now also lists a red or unfinished Database, Mutation (changed lines) or CodeQL run as not safe. A required check that is red still blocks the merge: fix it, or have the owner remove the rule for that merge and put it back (the rollback and step 1 above). |
| The design pictures pull request | It is opened with the workflow's token, which starts no `pull_request` run. The Design pictures workflow starts the four required checks on its branch by `workflow_dispatch` and turns on auto-merge (needs "Allow auto-merge" in the repository settings). It first closes any older pictures pull request, so only one is open. |
| Dependabot pull requests | They start the checks like any pull request. |

## 4. Release tags

A tag `v*` pushed by hand starts the Release workflow. Its `version` job now stops unless the tagged commit is on main, and the release job publishes only when every check of the run passed. The workflow file is the one of the tagged commit, though, so someone who can push could tag a commit of their own branch whose workflow skips that check. A ruleset that stops all tag creation would also stop the release job, which makes the tag with the workflow's token. So the ruleset below makes `v*` tags permanent: no one moves or deletes one. Check a release file by where it was built (section 5).

**Add the tag ruleset.**

```bash
gh api -X POST repos/Altirix/balance/rulesets --input claude/reviews/rulesets/tag-ruleset.json
```

**Check it.** The answer shows one tag ruleset:

```bash
gh api "repos/Altirix/balance/rulesets?targets=tag" --jq ".[] | [.id, .name, .enforcement] | @tsv"
```

**Rollback.** Delete it by the id that the check printed:

```bash
gh api -X DELETE repos/Altirix/balance/rulesets/<id>
```

## 5. Check where a release file was built

`--repo` alone accepts a file signed by any workflow of the repository, on any branch. These two flags accept only the Release workflow, run on main (a release made by hand, the documented way):

```bash
gh attestation verify balance-api-<version>.docker.tar.gz --repo Altirix/balance --signer-workflow Altirix/balance/.github/workflows/release.yml --source-ref refs/heads/main
```

A release from a pushed tag was built on the tag: use `--source-ref refs/tags/v<version>` for it. Put the release version, such as `0.6.0`, in place of `<version>`.

## 6. Pull requests from forks (DC-1)

No workflow runs on a self-hosted runner any more, so a fork's pull request cannot reach a machine of yours. As a second guard, make every outside contributor wait for an approval before their first workflow run, not only first-time contributors. The review could not read this setting (the proxy refused the Actions settings API). To set it:

```bash
gh api -X PUT repos/Altirix/balance/actions/permissions/fork-pr-contributor-approval -f approval_policy=all_external_contributors
```

To read it, and to go back to GitHub's default:

```bash
gh api repos/Altirix/balance/actions/permissions/fork-pr-contributor-approval
gh api -X PUT repos/Altirix/balance/actions/permissions/fork-pr-contributor-approval -f approval_policy=first_time_contributors
```
