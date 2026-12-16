#!/usr/bin/env bash
# Recomputes the hash of the pnpm dependency fetch (nix/pnpm-deps.hash) after pnpm-lock.yaml changed.
# Run from the repository root: nix/update-pnpm-hash.sh
# It builds the fetch with a dummy hash, reads the real one from Nix's mismatch error, writes it, and builds again to
# confirm. FLAKE overrides the flake reference (default: the git checkout, so new files must be `git add`ed).
set -euo pipefail

flake=${FLAKE:-.}
hash_file=nix/pnpm-deps.hash
dummy=sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=

if [ ! -f "$hash_file" ]; then
  echo "run this from the repository root" >&2
  exit 2
fi

old=$(cat "$hash_file")
echo "$dummy" > "$hash_file"
log=$(mktemp)
trap 'rm -f "$log"' EXIT

if nix build --no-link "$flake#balance-pnpm-deps" 2> "$log"; then
  echo "the build passed with the dummy hash, which cannot be right" >&2
  echo "$old" > "$hash_file"
  exit 1
fi
new=$(sed -n 's/^ *got: *\(sha256-[A-Za-z0-9+/=]*\).*/\1/p' "$log" | head -n 1)
if [ -z "$new" ]; then
  echo "no hash in the output of nix build:" >&2
  cat "$log" >&2
  echo "$old" > "$hash_file"
  exit 1
fi
echo "$new" > "$hash_file"
nix build --no-link "$flake#balance-pnpm-deps"
if [ "$new" = "$old" ]; then
  echo "unchanged: $new"
else
  echo "updated: $old -> $new"
fi
