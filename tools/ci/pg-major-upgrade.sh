#!/usr/bin/env bash
# Checks the Postgres major upgrade path of deploy/README.md ("Postgres major upgrades"):
# migrate a database on the old major, dump it with the new pg_dump, restore it on the new
# major, then check that the migration runner finds nothing to do and the schema is the same.
#
# Both servers run as containers that can reach each other on one Docker network. CI starts
# them as service containers. Settings (all required):
#
#   OLD_CONTAINER, NEW_CONTAINER  container IDs or names of the old and new server
#   OLD_HOST                      host name of the old server on the shared network
#   OLD_URL, NEW_URL              postgres:// URLs of the database `balance` on each, from this host
#   PGPASSWORD                    password of the `postgres` role on both
set -euo pipefail

: "${OLD_CONTAINER:?}" "${NEW_CONTAINER:?}" "${OLD_HOST:?}" "${OLD_URL:?}" "${NEW_URL:?}"
: "${PGPASSWORD:?}"

DB=balance
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

on_old() { docker exec -i -e PGPASSWORD "$OLD_CONTAINER" "$@"; }
on_new() { docker exec -i -e PGPASSWORD "$NEW_CONTAINER" "$@"; }
migrate() { pnpm --silent --filter @balance/api exec tsx src/db/migrate.ts "$@"; }

echo '1. Migrate on the old major'
DATABASE_URL=$OLD_URL migrate

echo '2. Write rows that use each kind of column: identity, bytea, jsonb, the event trigger'
on_old psql -v ON_ERROR_STOP=1 -U postgres -d "$DB" -q <<'SQL'
insert into groups (id, token_hash, name, base_currency, time_zone)
values ('0193d3b0-0000-7000-8000-000000000001', sha256('token'), 'Flat 3', 'GBP', 'Europe/London');
insert into devices (group_id, device_id, first_seen, last_seen)
values ('0193d3b0-0000-7000-8000-000000000001', 'device-test-1', '2026-12-01', '2026-12-02');
insert into pin_grants (group_id, grant_hash, device_id, created_on)
values ('0193d3b0-0000-7000-8000-000000000001', sha256('grant'), 'device-test-1', '2026-12-01');
insert into events (id, group_id, seq, type, entity_type, entity_id, base_version, entity_version,
                    author_kind, author_member_id, device_id, client_ts, conflict, schema_version,
                    payload, payload_hash)
values (gen_random_uuid(), '0193d3b0-0000-7000-8000-000000000001', 1, 'group.created', 'group',
        '0193d3b0-0000-7000-8000-000000000001', 0, 1, 'member', gen_random_uuid(),
        'device-test-1', now(), false, 1, '{"name": "Flat 3"}', sha256('payload'));
insert into fx_rates (date, base, quote, rate, source, fetched_at)
values ('2026-12-01', 'EUR', 'GBP', '0.8312', 'frankfurter', now());
SQL

echo '3. Dump with the pg_dump of the new major, restore on the new major'
on_new pg_dump -h "$OLD_HOST" -U postgres -d "$DB" -Fc >"$WORK/balance.dump"
on_new pg_restore -U postgres -d "$DB" --exit-on-error <"$WORK/balance.dump"

echo '4. The runner finds every migration applied and nothing pending'
DATABASE_URL=$NEW_URL migrate --status
DATABASE_URL=$NEW_URL migrate

echo '5. Same schema and rows on both'
# Lines that differ between two servers for the same schema: comments, settings, restrict keys.
normalise() { grep -vE '^(--|SET |SELECT pg_catalog|\\(un)?restrict )' | grep -v '^$'; }
on_new pg_dump -h "$OLD_HOST" -U postgres -d "$DB" --schema-only | normalise >"$WORK/old.sql"
on_new pg_dump -U postgres -d "$DB" --schema-only | normalise >"$WORK/new.sql"
diff -u "$WORK/old.sql" "$WORK/new.sql"
count="select concat_ws(' ', (select count(*) from events), (select count(*) from pin_grants),
  (select count(*) from drizzle.__drizzle_migrations))"
old_rows=$(on_old psql -U postgres -d "$DB" -tAc "$count")
new_rows=$(on_new psql -U postgres -d "$DB" -tAc "$count")
[ "$old_rows" = "$new_rows" ] || { echo "Row counts differ: $old_rows vs $new_rows" >&2; exit 1; }

echo 'Major upgrade check passed'
