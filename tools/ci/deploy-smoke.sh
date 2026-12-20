#!/usr/bin/env bash
# Starts the reference stack of deploy/compose.yaml as an operator would, and checks what only the
# running stack can show (.github/workflows/deploy-smoke.yml; Fable review DC-5). Run it from the
# repository root on a machine with Docker and Compose v2 and nothing on ports 80 and 443. It
# writes config/*.env with fresh passwords, builds the three images, and removes the stack, its
# volumes and those env files at the end. Never run it on a server: it replaces config/*.env.
set -euo pipefail

compose=(docker compose -f deploy/compose.yaml)
envs=(postgres api migrate worker web)

cleanup() {
  local status=$?
  if [ "$status" -ne 0 ]; then
    "${compose[@]}" ps -a || true
    "${compose[@]}" logs --no-color --tail 80 || true
  fi
  "${compose[@]}" down --volumes --remove-orphans > /dev/null 2>&1 || true
  for name in "${envs[@]}"; do rm -f "config/$name.env"; done
}

check() {
  echo "ok: $1"
}

fail() {
  echo "FAILED: $1" >&2
  exit 1
}

# A machine that has config/*.env runs a stack of its own: stop before anything is changed.
for name in "${envs[@]}"; do
  if [ -e "config/$name.env" ]; then fail "config/$name.env exists: this script would replace it"; fi
done
trap cleanup EXIT

# 1. The example files as they are: preflight refuses the placeholder passwords.
for name in "${envs[@]}"; do cp "config/$name.env.example" "config/$name.env"; done
if "${compose[@]}" run --rm --no-deps preflight > /dev/null 2>&1; then
  fail 'preflight accepted the placeholder passwords of the example files'
fi
check 'preflight refuses the placeholder passwords'

# 2. Real passwords, the same in every file that names them. Hex, so they fit in a URL as is.
owner=$(openssl rand -hex 24)
app=$(openssl rand -hex 24)
for name in "${envs[@]}"; do
  sed -e "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$owner/" \
    -e "s/^APP_DB_PASSWORD=.*/APP_DB_PASSWORD=$app/" \
    -e "s#^DATABASE_URL=postgres://balance:[^@]*@#DATABASE_URL=postgres://balance:$owner@#" \
    -e "s#^DATABASE_URL=postgres://balance_app:[^@]*@#DATABASE_URL=postgres://balance_app:$app@#" \
    -e 's/^RATES_ENABLED=.*/RATES_ENABLED=false/' \
    "config/$name.env.example" > "config/$name.env"
done
for name in "${envs[@]}"; do
  if grep -q 'change-me' "config/$name.env"; then fail "a placeholder is left in config/$name.env"; fi
done

# 3. The files parse, the images build, and Caddy accepts its config.
"${compose[@]}" config -q
check 'compose file parses'
"${compose[@]}" build
"${compose[@]}" run --rm --no-deps web caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
check 'caddy validate'

# 4. The stack starts: long running services healthy, one-shot services exited 0.
"${compose[@]}" up -d
deadline=$((SECONDS + 300))
for service in postgres api worker web; do
  while :; do
    id=$("${compose[@]}" ps -q "$service")
    state=$(docker inspect --format '{{.State.Health.Status}}' "$id" 2> /dev/null || echo missing)
    [ "$state" = healthy ] && break
    if [ "$SECONDS" -gt "$deadline" ]; then fail "$service is $state after 5 minutes"; fi
    sleep 5
  done
  check "$service healthy"
done
for service in preflight migrate db-roles; do
  code=$(docker inspect --format '{{.State.ExitCode}}' "$("${compose[@]}" ps -aq "$service")")
  [ "$code" = 0 ] || fail "$service exited with $code"
  check "$service exited 0"
done

# 5. Through Caddy, as a browser reaches it. SITE_ADDRESS=localhost has Caddy's own test CA.
site=(--silent --show-error --insecure --resolve localhost:443:127.0.0.1)
[ "$(curl --silent http://127.0.0.1/healthz)" = ok ] || fail 'plain HTTP /healthz'
check 'plain HTTP /healthz'
grep -q '"status":"ok"' <<< "$(curl "${site[@]}" https://localhost/v1/healthz)" || fail '/v1/healthz through Caddy'
check '/v1/healthz through Caddy'

# Read the whole answer before grep: `grep -q` stops at the first match, and with pipefail the
# writer that then gets SIGPIPE fails the check even though the header is there.
headers() { curl "${site[@]}" --output /dev/null --dump-header - "https://localhost$1" | tr -d '\r'; }
grep -qi '^content-security-policy: default-src' <<< "$(headers /)" || fail 'no CSP header on /'
check 'CSP header on /'
grep -qi '^cache-control: no-cache' <<< "$(headers /new)" || fail 'no Cache-Control: no-cache on /new (DC-9)'
check 'Cache-Control no-cache on a client route'
grep -qi '^cache-control: no-store' <<< "$(headers /g)" || fail 'no Cache-Control: no-store on /g'
check 'Cache-Control no-store on the group link page'
if grep -qi '^alt-svc:' <<< "$(headers /)"; then fail 'Caddy advertises a protocol the host does not publish'; fi
check 'no Alt-Svc header'

code=$(head -c 3000001 /dev/zero | curl "${site[@]}" --output /dev/null --write-out '%{http_code}' \
  --header 'content-type: application/json' --data-binary @- https://localhost/v1/groups)
[ "$code" = 413 ] || fail "a body of 3 MB + 1 byte got $code, not 413"
check 'a body over 3 MB is refused'

# 6. The API and the worker are connected, and not as the owner of the schema (DC-4).
owner_sql() {
  "${compose[@]}" exec -T postgres psql -U "$db_owner" -d "$db_name" -tAc "$1"
}
db_owner=$(sed -n 's/^POSTGRES_USER=//p' config/postgres.env)
db_name=$(sed -n 's/^POSTGRES_DB=//p' config/postgres.env)
users=$(owner_sql "select string_agg(distinct usename, ',') from pg_stat_activity
  where datname = current_database() and pid <> pg_backend_pid() and usename is not null")
[ "$users" = balance_app ] || fail "the database sessions belong to '$users', not balance_app only"
check 'api and worker connect as balance_app only'
[ "$(owner_sql "select rolsuper from pg_roles where rolname = 'balance_app'")" = f ] ||
  fail 'balance_app is a superuser'
check 'balance_app is no superuser'

# 7. The operator tool works in the container, as the quick start runs it.
created=$("${compose[@]}" exec -T api node --import tsx src/admin/cli.ts groups create --name Smoke \
  --currency EUR --member Ana --member Ben --base-url https://localhost)
grep -q 'Created group' <<< "$created" || fail 'groups create'
check 'groups create'

# 8. An attachment goes into the volume "files" and comes back (DC-7). The file is a plain WebP
# of 50 bytes: a VP8 frame header of 800 x 600 and filler, no metadata.
group=$(sed -n 's|^https://localhost/g#.*g=\([0-9a-f-]*\).*|\1|p' <<< "$created")
token=$(sed -n 's|^https://localhost/g#t=\([^&]*\)&.*|\1|p' <<< "$created")
[ -n "$group" ] && [ -n "$token" ] || fail 'no join link in the output of groups create'
file=$(mktemp)
printf 'RIFF\x2a\0\0\0WEBPVP8 \x1e\0\0\0\x10\x02\0\x9d\x01\x2a\x20\x03\x58\x02' > "$file"
head -c 20 /dev/zero | tr '\0' '\7' >> "$file"
sha=$(sha256sum "$file" | cut -d' ' -f1)
attachment=0193e5a0-0000-7000-8000-00000000d0c7
url="https://localhost/v1/groups/$group/attachments/$attachment"
code=$(curl "${site[@]}" --output /dev/null --write-out '%{http_code}' --request PUT \
  --header "authorization: Bearer $token" --header 'content-type: image/webp' \
  --header "x-attachment-sha256: $sha" --data-binary "@$file" "$url")
[ "$code" = 201 ] || fail "the attachment upload got $code, not 201"
check 'attachment upload'
back=$(curl "${site[@]}" --fail --header "authorization: Bearer $token" "$url" | sha256sum | cut -d' ' -f1)
rm -f "$file"
[ "$back" = "$sha" ] || fail 'the attachment read back differs from the upload'
check 'attachment read back'
"${compose[@]}" exec -T worker test -s "/var/lib/balance/files/$group/$attachment" ||
  fail 'the worker does not see the attachment file'
check 'the worker sees the attachment file'

echo 'Deploy smoke: every check passed.'
