# Required checks on main, and release tags

Commands for the repository owner (Fable review, area 6: DC-3 and DC-2). Agents cannot change the rulesets, so a person runs them, once, with the [GitHub CLI](https://cli.github.com/) signed in as an admin of `Altirix/balance`.

## 1. State on 2026-12-19 (read with `gh api`)

| Ruleset | Target | Rules |
|---|---|---|
| `no push to main` (id `29716697`) | branch `~DEFAULT_BRANCH` | `deletion`, `non_fast_forward`, `required_linear_history`, `pull_request` (0 approvals, squash or rebase) |
| Tag rulesets | none | `gh api "repos/Altirix/balance/rulesets?targets=tag"` returns `[]` |

No check is required. A red pull request merges like a green one.

## 2. When to run the commands

Run section 3 after the branch with these changes (`v06c/F6`) is on main. Before that:

| Name | Why it has to be on main first |
|---|---|
| `CI result` | The job is new in `.github/workflows/ci.yml`. A pull request run uses the workflow of its merge commit, so it gets this check once main has it. |
| `postgres`, `mutation-changed` | Until then, these workflows have a `paths:` filter. A pull request that changes none of the paths never starts them, and a required check that never starts blocks the merge forever. They now start on every pull request and skip their work, which counts as passed. |

An open pull request gets the new checks with its next push, or by closing and reopening it.

## 3. Required status checks on main

The four checks, by the name GitHub shows on a pull request. `integration_id` 15368 is GitHub Actions, so only a run of this repository's workflows can satisfy them, not a status that some other app posts.

| Check | Workflow | What it covers |
|---|---|---|
| `CI result` | CI (`ci.yml`) | Fails unless every job of CI passed or was skipped: `check`, `boards`, `audit`, the five `unit` parts, `coverage`, the six `e2e` parts. One name, so a renamed job or a new matrix part needs no ruleset change. |
| `postgres` | Database (`database.yml`) | Migrations on Postgres 17 and 19 and the major upgrade. Skipped (passed) when the pull request changes nothing it checks. |
| `mutation-changed` | Mutation (changed lines) (`mutation-changed.yml`) | Mutation tests of the changed money logic lines. Ends early (passed) when `packages/core` and the mutation setup are unchanged. |
| `analyze` | CodeQL (`codeql.yml`) | The CodeQL scan ran. Its findings are gated by the code scanning rule in step 2. |

"Require branches to be up to date before merging" stays off (`strict_required_status_checks_policy: false`): a pull request is not re-run each time main moves.

**Step 1: add the required checks.** The `PUT` replaces the whole rule list, so it repeats the four rules the ruleset has now.

```bash
gh api -X PUT repos/Altirix/balance/rulesets/29716697 --input - <<'EOF'
{
  "name": "no push to main",
  "target": "branch",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] } },
  "bypass_actors": [],
  "rules": [
    { "type": "deletion" },
    { "type": "non_fast_forward" },
    { "type": "required_linear_history" },
    {
      "type": "pull_request",
      "parameters": {
        "required_approving_review_count": 0,
        "dismiss_stale_reviews_on_push": false,
        "require_code_owner_review": false,
        "require_last_push_approval": false,
        "required_review_thread_resolution": false,
        "required_reviewers": [],
        "require_extra_approval_for_unattributed_changes": true,
        "allowed_merge_methods": ["squash", "rebase"]
      }
    },
    {
      "type": "required_status_checks",
      "parameters": {
        "strict_required_status_checks_policy": false,
        "do_not_enforce_on_create": false,
        "required_status_checks": [
          { "context": "CI result", "integration_id": 15368 },
          { "context": "postgres", "integration_id": 15368 },
          { "context": "mutation-changed", "integration_id": 15368 },
          { "context": "analyze", "integration_id": 15368 }
        ]
      }
    }
  ]
}
EOF
```

**Step 2 (optional, after step 1 works): CodeQL findings block a merge.** The same list plus a `code_scanning` rule: a pull request with a new CodeQL error, or a new security alert of high or critical severity, cannot merge. Run it as step 1, with this rule added after the `required_status_checks` rule:

```json
{
  "type": "code_scanning",
  "parameters": {
    "code_scanning_tools": [
      { "tool": "CodeQL", "alerts_threshold": "errors", "security_alerts_threshold": "high_or_higher" }
    ]
  }
}
```

**Check it.** The answer lists the six rules:

```bash
gh api repos/Altirix/balance/rulesets/29716697 --jq '.rules[].type'
```

**Rollback.** This puts the ruleset back as it was on 2026-12-19: no required check, no code scanning rule.

```bash
gh api -X PUT repos/Altirix/balance/rulesets/29716697 --input - <<'EOF'
{
  "name": "no push to main",
  "target": "branch",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] } },
  "bypass_actors": [],
  "rules": [
    { "type": "deletion" },
    { "type": "non_fast_forward" },
    { "type": "required_linear_history" },
    {
      "type": "pull_request",
      "parameters": {
        "required_approving_review_count": 0,
        "dismiss_stale_reviews_on_push": false,
        "require_code_owner_review": false,
        "require_last_push_approval": false,
        "required_review_thread_resolution": false,
        "required_reviewers": [],
        "require_extra_approval_for_unattributed_changes": true,
        "allowed_merge_methods": ["squash", "rebase"]
      }
    }
  ]
}
EOF
```

**Before this branch is on main**, a gate with today's job names works too. Use step 1 with this list in place of the four checks, and replace it with the four once this branch is on main. Matrix names are listed one by one, so a new `unit` or `e2e` part would need a ruleset change.

```json
[
  { "context": "check", "integration_id": 15368 },
  { "context": "boards", "integration_id": 15368 },
  { "context": "audit", "integration_id": 15368 },
  { "context": "unit (1)", "integration_id": 15368 },
  { "context": "unit (2)", "integration_id": 15368 },
  { "context": "unit (3)", "integration_id": 15368 },
  { "context": "unit (4)", "integration_id": 15368 },
  { "context": "unit (5)", "integration_id": 15368 },
  { "context": "coverage", "integration_id": 15368 },
  { "context": "e2e (design-1)", "integration_id": 15368 },
  { "context": "e2e (design-2)", "integration_id": 15368 },
  { "context": "e2e (scan-1)", "integration_id": 15368 },
  { "context": "e2e (scan-2)", "integration_id": 15368 },
  { "context": "e2e (main-1)", "integration_id": 15368 },
  { "context": "e2e (main-2)", "integration_id": 15368 },
  { "context": "analyze", "integration_id": 15368 }
]
```

These names were read from the check runs of pull request 294 (`gh api repos/Altirix/balance/commits/7abf676c2f94647d74cb70d75f294638eb76d5b9/check-runs`).

### What changes for pull requests

| Case | What to do |
|---|---|
| A red check that also fails on main | The `red-vs-main` job says whether it is unrelated. It now also lists a red or unfinished Database, Mutation (changed lines) or CodeQL run as not safe. A required check that is red still blocks the merge: fix it, or have the owner remove the rule for that merge and put it back (the rollback and step 1 above). |
| The design pictures pull request | It is opened with the workflow's token, which starts no workflow. Close and reopen it once: that starts its checks. Its description says so. |
| Dependabot pull requests | They start the checks like any pull request. |

## 4. Release tags

A tag `v*` pushed by hand starts the Release workflow. Its `version` job now stops unless the tagged commit is on main, and the release job publishes only when every check of the run passed. The workflow file is the one of the tagged commit, though, so someone who can push could tag a commit of their own branch whose workflow skips that check. A ruleset that stops all tag creation would also stop the release job, which makes the tag with the workflow's token. So the ruleset below makes `v*` tags permanent: no one moves or deletes one. Check a release file by where it was built (section 5).

**Add the tag ruleset.**

```bash
gh api -X POST repos/Altirix/balance/rulesets --input - <<'EOF'
{
  "name": "release tags never move",
  "target": "tag",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["refs/tags/v*"], "exclude": [] } },
  "bypass_actors": [],
  "rules": [
    { "type": "deletion" },
    { "type": "update" },
    { "type": "non_fast_forward" }
  ]
}
EOF
```

**Check it.** The answer shows one tag ruleset:

```bash
gh api "repos/Altirix/balance/rulesets?targets=tag" --jq '.[] | [.id, .name, .enforcement] | @tsv'
```

**Rollback.** Delete it by the id that the check printed:

```bash
gh api -X DELETE repos/Altirix/balance/rulesets/<id>
```

## 5. Check where a release file was built

`--repo` alone accepts a file signed by any workflow of the repository, on any branch. These two flags accept only the Release workflow, run on main (a release made by hand, the documented way):

```bash
gh attestation verify "balance-api-$VERSION.docker.tar.gz" --repo Altirix/balance \
  --signer-workflow Altirix/balance/.github/workflows/release.yml --source-ref refs/heads/main
```

A release from a pushed tag was built on the tag: use `--source-ref "refs/tags/v$VERSION"` for it.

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
