#!/usr/bin/env bash
# Runs CI checks side by side and fails when any of them fails.
#
# Usage: tools/ci/parallel.sh '<name>=<command>' ['<name>=<command>' ...]
#
# Each command's output is kept apart and printed as one folded group in the log once all have
# ended, so the logs do not interleave. The failed checks are named at the end.
set -uo pipefail

logs=$(mktemp -d)
names=()
pids=()
for check in "$@"; do
  name=${check%%=*}
  command=${check#*=}
  names+=("$name")
  bash -c "$command" > "$logs/${#pids[@]}.log" 2>&1 &
  pids+=("$!")
done

failed=()
for i in "${!pids[@]}"; do
  if wait "${pids[$i]}"; then status=ok; else status=FAILED; failed+=("${names[$i]}"); fi
  echo "::group::${names[$i]} ($status)"
  cat "$logs/$i.log"
  echo '::endgroup::'
done
rm -rf "$logs"

if [ "${#failed[@]}" -gt 0 ]; then
  for name in "${failed[@]}"; do echo "::error title=${name}::${name} failed (open its group above)"; done
  exit 1
fi
