#!/usr/bin/env bash
# The time of this workflow run against its CI tier's aim and limit (docs/guide/developer-guide.md,
# section 10). Prints the time from the run's start and the part of it spent waiting for a free
# runner, and warns past the aim or the limit. It never fails the run: waiting for runners (other
# pull requests take them) is not the change's fault. Each job's `timeout-minutes` holds the limit.
#
# Usage: tools/ci/tier-time.sh '<tier name>' <aim in minutes> <limit in minutes>
# Needs GH_TOKEN with actions: read, and GITHUB_REPOSITORY and GITHUB_RUN_ID (set by Actions).
set -euo pipefail

tier=$1
aim=$2
limit=$3
run="repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"
started=$(gh api "$run" --jq .run_started_at)
first_job=$(gh api "$run/jobs?per_page=100" --jq '[.jobs[].started_at | select(. != null)] | min')
now=$(date +%s)
seconds=$((now - $(date -d "$started" +%s)))
waited=$(($(date -d "$first_job" +%s) - $(date -d "$started" +%s)))
took="$((seconds / 60))m $((seconds % 60))s"
echo "$tier took $took, of which ${waited}s before the first job started (aim ${aim} min, limit ${limit} min)." |
  tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"

if [ "$seconds" -gt $((limit * 60)) ]; then
  echo "::warning title=$tier over its limit::$took, limit $limit min"
elif [ "$seconds" -gt $((aim * 60)) ]; then
  echo "::warning title=$tier over its aim::$took, aim $aim min"
fi
