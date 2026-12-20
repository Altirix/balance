#!/usr/bin/env bash
# The time of this workflow run against its CI tier's aim and limit (docs/guide/developer-guide.md,
# section 10): a note under the aim, a warning past it, a failure past the limit. Counts from the
# run's start, waiting for runners included, as the person waiting for it sees it.
#
# Usage: tools/ci/tier-time.sh '<tier name>' <aim in minutes> <limit in minutes>
# Needs GH_TOKEN with actions: read, and GITHUB_REPOSITORY and GITHUB_RUN_ID (set by Actions).
set -euo pipefail

tier=$1
aim=$2
limit=$3
started=$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID" --jq .run_started_at)
seconds=$(($(date +%s) - $(date -d "$started" +%s)))
took="$((seconds / 60))m $((seconds % 60))s"
echo "$tier took $took (aim ${aim} min, limit ${limit} min)." | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"

if [ "$seconds" -gt $((limit * 60)) ]; then
  echo "::error title=$tier over its limit::$took, limit $limit min"
  exit 1
elif [ "$seconds" -gt $((aim * 60)) ]; then
  echo "::warning title=$tier over its aim::$took, aim $aim min"
fi
