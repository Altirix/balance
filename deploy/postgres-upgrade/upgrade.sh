#!/usr/bin/env bash
# Moves the Balance database to a new Postgres major version with a dump and a restore.
#
# Run it from the repository root, after deploy/compose.yaml names the new postgres image:
#
#   deploy/postgres-upgrade/upgrade.sh OLD_IMAGE [OLD_VOLUME] [OLD_MOUNT]
#
# OLD_IMAGE   the postgres image the data was written with, digest included.
# OLD_VOLUME  the Docker volume that holds it. Default: balance_postgres.
# OLD_MOUNT   where that image mounts the volume. Default: /var/lib/postgresql.
#
# Postgres 17 used another volume and mount point. For 17 to 19:
#
#   deploy/postgres-upgrade/upgrade.sh postgres:17-alpine@sha256:f9cf3e1f... balance_pgdata /var/lib/postgresql/data
#
# The old data is never changed or deleted. deploy/README.md ("Postgres major upgrades") has the
# whole procedure, the checks, and the way back.
set -euo pipefail

usage() {
  sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

[ $# -ge 1 ] && [ $# -le 3 ] || usage
OLD_IMAGE=$1
OLD_VOLUME=${2:-balance_postgres}
OLD_MOUNT=${3:-/var/lib/postgresql}

HERE=$(cd "$(dirname "$0")" && pwd)
COUNTS_SQL="$HERE/table-counts.sql"
ENV_FILE=config/postgres.env
BACKUP_DIR=${BACKUP_DIR:-$HOME}
OLD_NAME=balance-postgres-upgrade-old
WAIT_SECONDS=${WAIT_SECONDS:-120}
compose() { docker compose -f deploy/compose.yaml "$@"; }
say() { printf '\n== %s\n' "$*"; }
fail() {
  printf '\nStopped: %s\n' "$*" >&2
  exit 1
}

[ -f deploy/compose.yaml ] || fail 'run this from the repository root.'
[ -f "$ENV_FILE" ] || fail "$ENV_FILE is missing."

NEW_IMAGE=$(compose config --images | grep '^postgres:' | sort -u)
[ "$(printf '%s\n' "$NEW_IMAGE" | wc -l)" -eq 1 ] || fail 'compose names more than one postgres image.'
[ "$NEW_IMAGE" != "$OLD_IMAGE" ] || fail 'compose still names the old image. Update deploy/compose.yaml first.'
docker volume inspect "$OLD_VOLUME" >/dev/null 2>&1 || fail "no volume $OLD_VOLUME."

# The old image must find a cluster in the volume. Without one, its entrypoint would make an empty
# cluster, and the upgrade would copy nothing.
docker run --rm --network none -v "$OLD_VOLUME:$OLD_MOUNT:ro" --entrypoint sh "$OLD_IMAGE" \
  -c 'test -s "$PGDATA/PG_VERSION"' ||
  fail "$OLD_IMAGE finds no cluster in $OLD_VOLUME at $OLD_MOUNT. Check the volume and the mount point."

# psql or pg_* in a container, with the user and database of config/postgres.env.
in_db() {
  local container=$1
  shift
  docker exec -i "$container" sh -c "$* -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\""
}

# Waits for a server that takes TCP connections. The entrypoint's first-start server listens on the
# socket only, so this does not pass before the init is done.
wait_ready() {
  local container=$1 i
  for i in $(seq "$WAIT_SECONDS"); do
    if docker exec "$container" sh -c 'pg_isready -q -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'; then
      return 0
    fi
    sleep 1
  done
  fail "$container was not ready after $WAIT_SECONDS seconds. See: docker logs $container"
}

stamp=$(date +%Y%m%d-%H%M%S)
umask 077
mkdir -p "$BACKUP_DIR"
DUMP="$BACKUP_DIR/balance-postgres-$stamp.dump"
OLD_COUNTS="$BACKUP_DIR/balance-postgres-$stamp.counts-old.txt"
NEW_COUNTS="$BACKUP_DIR/balance-postgres-$stamp.counts-new.txt"

say 'Stopping the stack, so nothing writes during the copy'
compose stop

say "Starting the old server ($OLD_IMAGE) on $OLD_VOLUME"
docker rm -f "$OLD_NAME" >/dev/null 2>&1 || true
docker run -d --name "$OLD_NAME" --network none --env-file "$ENV_FILE" \
  -v "$OLD_VOLUME:$OLD_MOUNT" "$OLD_IMAGE" >/dev/null
trap 'docker rm -f "$OLD_NAME" >/dev/null 2>&1 || true' EXIT
wait_ready "$OLD_NAME"

say "Dumping to $DUMP"
in_db "$OLD_NAME" psql -XAtq -v ON_ERROR_STOP=1 <"$COUNTS_SQL" >"$OLD_COUNTS"
in_db "$OLD_NAME" pg_dump -Fc >"$DUMP"
[ -s "$DUMP" ] || fail 'the dump is empty.'
docker rm -f "$OLD_NAME" >/dev/null
trap - EXIT

say "Starting the new server ($NEW_IMAGE)"
compose up -d postgres
NEW_NAME=$(compose ps -q postgres)
[ -n "$NEW_NAME" ] || fail 'the postgres service did not start.'
wait_ready "$NEW_NAME"

tables=$(in_db "$NEW_NAME" psql -XAtq -c \
  "\"SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')\"")
[ "$tables" = 0 ] ||
  fail "the new cluster already has $tables tables. Nothing was restored. The dump is $DUMP."

say 'Restoring in one transaction'
in_db "$NEW_NAME" pg_restore --exit-on-error --single-transaction --no-owner <"$DUMP"
docker exec "$NEW_NAME" sh -c 'vacuumdb -q --analyze-in-stages -U "$POSTGRES_USER" -d "$POSTGRES_DB"'

say 'Comparing the row count of every table'
in_db "$NEW_NAME" psql -XAtq -v ON_ERROR_STOP=1 <"$COUNTS_SQL" >"$NEW_COUNTS"
if ! diff -u "$OLD_COUNTS" "$NEW_COUNTS"; then
  fail "row counts differ. The stack stays stopped. The old data in $OLD_VOLUME is untouched."
fi
echo "$(wc -l <"$NEW_COUNTS") tables, same row counts."

say 'Starting the stack'
compose up -d

cat <<EOF

Done. The database runs on $NEW_IMAGE.
- Dump: $DUMP (keep it off the server until you no longer need it)
- The old cluster is untouched in volume $OLD_VOLUME at $OLD_MOUNT.
  Check the app, then remove it as deploy/README.md says.
EOF
