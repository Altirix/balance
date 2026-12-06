# Balance deployment

This guide runs Balance with Docker Compose, on any system with Docker. On NixOS, use the flake and its module instead: see [nixos.md](nixos.md).

| File | Purpose |
|---|---|
| `deploy/compose.yaml` | Services, networks, volumes, ports. No secrets. Has a check for placeholder passwords. |
| `deploy/Dockerfile` | One file, three image targets: `api`, `worker`, `web`. |
| `deploy/nixos.md`, `flake.nix`, `nix/` | The NixOS route: packages, the `services.balance` module, and its checks. |
| `.dockerignore` | Keeps tests, docs, and `config/*.env` out of the build context. |
| `config/postgres.env.example` | Template for database settings. |
| `config/Caddyfile` | Serves the web app. Sends `/v1` to the API. Sets cache rules. |
| `config/security-headers.caddy` | Strict CSP and other security headers. Imported by the Caddyfile. |
| `config/limits.json` | Rate limits, group quota, and instance caps. Read by the API at start. |
| `config/api.env.example` | Template for API settings, including the proxy hop count. |
| `config/migrate.env.example` | Template for the migration job: only `DATABASE_URL`. |
| `config/minio.env.example` | Template for object storage settings. |
| `config/worker.env.example` | Template for the worker: tick interval, batch size, health file, exchange rate fetch, attachment clean up. |
| `config/web.env.example` | Template for Caddy: the site address (your domain) and the API upstream. |
| `deploy/compose.scan.yaml` | Optional overlay: a vision runtime (Ollama) on your GPU for the receipt scan. Never started. |
| `config/scan.env.example` | Template for the scan: runtime URL, model, timeout, queue. Without it the scan is off. |
| `config/postgres.env` | Real database settings. Not committed. |
| `config/minio.env` | Real object storage settings. Not committed. |
| `config/worker.env` | Real worker settings. Not committed. |
| `config/api.env` | Real API settings. Not committed. |
| `config/migrate.env` | Real migration job settings. Not committed. |
| `config/web.env` | Real Caddy settings. Not committed. |
| `config/scan.env` | Real scan settings. Not committed. Only for the scan overlay. |

## Not tested

| Fact | Detail |
|---|---|
| Images | Never built. No Docker daemon was available when `deploy/Dockerfile` was written. |
| Stack | Never started. No health check, no Caddy config, and no MinIO check ever ran. The stack was never built or run, also after the port change below. |
| Caddyfile | Never loaded by a Caddy binary. `caddy validate` was not run (no Caddy binary was available). The new global block (`admin off`, ports 8080 and 8443, `auto_https disable_redirects`), the `http://` site, and `request_body` are untested. |
| Hosted scan | The Claude API provider was never called. No key was available. Its tests use a fake `fetch`. The request shape follows the API documentation and is not checked against the live service. See the section "Receipt scan with the Claude API". |
| Scan overlay | `deploy/compose.scan.yaml` was never started. No GPU was available. `docker compose config` parses it. The GPU reservation, the Ollama health check, the model pull, and the scan itself are untested. See the section "Receipt scan". |
| What was checked | `docker compose config` parses `compose.yaml`. Every `COPY` path in the Dockerfile was read against the real file layout. The ESLint rules and the dependency graph test pass. |
| What may break | A pnpm install error, a missing file in an image, a health check that fails, the MinIO health command, Caddy file rights. Expect to fix small things on the first build. |

Please run the build and the start below once, and report what failed.

## First deploy checklist

Do these steps in order on a machine with Docker and Compose v2. Run every command from the repository root. Stop at the first step that fails, and fix it before you go on. Each step names the result that proves it. Nobody on the project has run any of these steps yet.

| # | Step | What proves it | State |
|---|---|---|---|
| 1 | Copy the env files and set real passwords | No output from the placeholder search | Not yet run by the project |
| 2 | Parse the compose file | No output, exit code 0 | Not yet run by the project |
| 3 | Build the three images | Three `balance-*` images with tag `local` | Not yet run by the project |
| 4 | Check the Caddy config | `Valid configuration` | Not yet run by the project |
| 5 | Bring up the stack | Long running services `healthy`, one-shot services `Exited (0)` | Not yet run by the project |
| 6 | Migrate | `migrations applied` in the log, and the tables exist | Not yet run by the project |
| 7 | MinIO init | `minio-init` exited 0, and the API logs `object storage ready (s3)` | Not yet run by the project |
| 8 | Health checks through Caddy | `ok`, a JSON `status` of `ok`, and a CSP header | Not yet run by the project |
| 9 | Rate provider fetch | `rates backfilled` in the worker log, and rows in `fx_rates` | Not yet run by the project |
| 10 | Scan overlay: image tag and digest | `docker pull` works, and you hold a digest | Not yet run by the project |
| 11 | Scan overlay: start and pull the model | `ollama list` shows the model | Not yet run by the project |
| 12 | Scan overlay: close the network | `true` from `network inspect`, and `receipt scan is on` in the API log | Not yet run by the project |
| 13 | Backup and restore drill | The restored scratch database has the same event count | Not yet run by the project |

Steps 10 to 12 are optional. Skip them when you do not use the scan.

**Step 1: copy the env files and set real passwords.** Edit each file as in the section "Start". Then search for placeholders:

```bash
cp config/postgres.env.example config/postgres.env
cp config/minio.env.example config/minio.env
cp config/api.env.example config/api.env
cp config/migrate.env.example config/migrate.env
cp config/worker.env.example config/worker.env
cp config/web.env.example config/web.env
```

```bash
grep -l 'change-me' config/postgres.env config/minio.env config/api.env config/migrate.env config/worker.env
```

The search must print nothing. The `preflight` service also stops the stack when it finds a placeholder.

**Step 2: parse the compose file.**

```bash
docker compose -f deploy/compose.yaml config -q
```

**Step 3: build the images.** Expect small fixes on the first build (see "Not tested").

```bash
docker compose -f deploy/compose.yaml build
```

```bash
docker image ls balance-api balance-worker balance-web
```

**Step 4: check the Caddy config.** This runs `caddy validate` in the `web` image, with `config/web.env`. It starts no server.

```bash
docker compose -f deploy/compose.yaml run --rm --no-deps web caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
```

**Step 5: bring up the stack.**

```bash
docker compose -f deploy/compose.yaml up -d
```

```bash
docker compose -f deploy/compose.yaml ps -a
```

`postgres`, `minio`, `api`, `worker`, and `web` must read `healthy`. `preflight`, `migrate`, and `minio-init` must read `Exited (0)`. Wait up to two minutes: `worker` has a 120 second start period.

**Step 6: migrate.** The log shows one line from the one-shot `migrate` service. The table list shows `events`, `groups`, `fx_rates`, and the other tables of the section "Database tables" in `docs/02-architecture.md`.

```bash
docker compose -f deploy/compose.yaml logs --no-log-pipe migrate
```

```bash
docker compose -f deploy/compose.yaml exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "\dt"'
```

**Step 7: MinIO init.** The app user must be able to use the bucket. The API proves this at its start.

```bash
docker compose -f deploy/compose.yaml logs --no-log-pipe minio-init api
```

**Step 8: health checks through Caddy.** Use your domain. The first call is the plain HTTP health route. The second is the API through Caddy. The third shows the CSP header.

```bash
curl -s http://your.domain.example/healthz
```

```bash
curl -s https://your.domain.example/v1/healthz
```

```bash
curl -sI https://your.domain.example/ | grep -i content-security-policy
```

**Step 9: rate provider fetch.** The worker fetches at its first tick. The worker needs outbound HTTPS to the provider host. Wait one tick if the first query shows no rows.

```bash
docker compose -f deploy/compose.yaml logs --no-log-pipe worker
```

```bash
docker compose -f deploy/compose.yaml exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "select count(*), max(date) from fx_rates"'
```

**Step 10: scan overlay, image tag and digest.** The command `docker pull` fails when the tag `0.12.6` does not exist. Then pick a tag that does, and set `SCAN_RUNTIME_IMAGE` to it. Read the digest and keep it in the shell. Use the same value on every later compose command for the overlay.

```bash
docker pull ollama/ollama:0.12.6
```

```bash
docker inspect --format '{{index .RepoDigests 0}}' ollama/ollama:0.12.6
```

```bash
export SCAN_RUNTIME_IMAGE=ollama/ollama:0.12.6@sha256:<digest from the previous command>
```

**Step 11: scan overlay, start and pull the model.** The host needs an NVIDIA GPU and the NVIDIA Container Toolkit. The model name is `SCAN_MODEL` of `config/scan.env`. The pull needs outbound internet, so the `scan` network is not yet internal.

```bash
cp config/scan.env.example config/scan.env
```

```bash
docker compose -f deploy/compose.yaml -f deploy/compose.scan.yaml up -d
```

```bash
docker compose -f deploy/compose.yaml -f deploy/compose.scan.yaml exec scan-runtime ollama pull qwen2.5vl:7b
```

```bash
docker compose -f deploy/compose.yaml -f deploy/compose.scan.yaml exec scan-runtime ollama list
```

**Step 12: scan overlay, close the network.** After the pull, restart with `SCAN_NETWORK_INTERNAL=true`. The runtime then has no route to the internet. Then check the API.

```bash
SCAN_NETWORK_INTERNAL=true docker compose -f deploy/compose.yaml -f deploy/compose.scan.yaml up -d
```

```bash
docker network inspect balance_scan --format '{{.Internal}}'
```

```bash
docker compose -f deploy/compose.yaml -f deploy/compose.scan.yaml logs --no-log-pipe api
```

```bash
curl -s https://your.domain.example/v1/scan/status
```

The status answer must read `"enabled":true`. After this, run the evaluation (section "Choose a model") before you trust the model.

**Step 13: backup and restore drill.** The drill dumps the database, restores it into a scratch database, and compares the event count. It also archives the MinIO volume. Run it on a stack with some data, such as a test group. Keep the files out of the repository.

```bash
docker compose -f deploy/compose.yaml exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$HOME/balance-drill.dump"
```

```bash
docker compose -f deploy/compose.yaml exec -T postgres sh -c 'createdb -U "$POSTGRES_USER" balance_drill'
```

```bash
docker compose -f deploy/compose.yaml exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d balance_drill --no-owner' < "$HOME/balance-drill.dump"
```

Compare the two counts. They must be equal:

```bash
docker compose -f deploy/compose.yaml exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tc "select count(*) from events"; psql -U "$POSTGRES_USER" -d balance_drill -tc "select count(*) from events"'
```

Remove the scratch database:

```bash
docker compose -f deploy/compose.yaml exec -T postgres sh -c 'dropdb -U "$POSTGRES_USER" balance_drill'
```

Archive the attachment files. The listing must show the bucket folder `balance-attachments` (the value of `MINIO_BUCKET`):

```bash
docker run --rm -v balance_miniodata:/data:ro -v "$HOME":/backup "$(docker compose -f deploy/compose.yaml config --images | grep '^postgres:')" tar czf /backup/balance-drill-minio.tgz -C /data .
```

```bash
tar tzf "$HOME/balance-drill-minio.tgz" | head
```

The volume `balance_caddydata` holds the certificates. Back it up the same way when you want to keep them. A real restore of the files means a stopped stack and a fresh volume: this drill does not cover it.

## Images

| Service | Image | What it holds | Runs as |
|---|---|---|---|
| `api` and `migrate` | `balance-api` (target `api`) | Node 22 and the TypeScript source. Started with `node --import tsx`. | user `node`, read-only root, `/tmp` in memory |
| `worker` | `balance-worker` (target `worker`) | Same, plus the API source (it imports `@balance/api/store`). | user `node`, read-only root, `/tmp` in memory |
| `web` | `balance-web` (target `web`) | Caddy, the built app in `/srv/web`, `config/Caddyfile`. | user `balance` (10001), read-only root, volumes for `/data` and `/config` |

| Topic | Detail |
|---|---|
| No JavaScript build | The API and worker have no build step. The images run TypeScript through `tsx`, which is a dev dependency, so the install keeps dev dependencies. The images are larger than a compiled build would be. |
| pnpm | The build runs `corepack enable`. Corepack takes the pnpm version from `packageManager` in the root `package.json` (10.28.0). The install uses `--frozen-lockfile`. |
| Node | `node:22-alpine`, pinned by digest. Same major version as `.nvmrc`. |
| Source is part of the image | A code change needs `docker compose build`. The old setup mounted the checkout. |
| Limits file | `config/limits.json` is mounted read-only at `/etc/balance/limits.json`. Compose sets `LIMITS_FILE` to it. Restart `api` and `worker` after you edit it. |
| Hardening | `cap_drop: ALL`, `no-new-privileges` (api, worker, migrate), read-only root, `init: true`. `web` has no capability at all: Caddy listens on 8080 and 8443 inside the container, and compose maps host ports 80 and 443 to them. |
| Migration job | `migrate` reads `config/migrate.env` (only `DATABASE_URL`), not `api.env`. It gets no object storage secret and no other API setting. The script reads `DATABASE_URL` only (`loadMigrateConfig`), and refuses a placeholder password. |
| Caddy admin | The admin API is off (`admin off`). The health check asks `http://127.0.0.1:8080/healthz`. |
| Request size | Caddy refuses a `/v1` body over 3 MB (the largest API body is a 2 MiB photo). |

## Start

You need Docker with Compose v2. Run these commands from the repository root. Copy each template to its real name, then edit the passwords:

```bash
cp config/postgres.env.example config/postgres.env
cp config/minio.env.example config/minio.env
cp config/api.env.example config/api.env
cp config/migrate.env.example config/migrate.env
cp config/worker.env.example config/worker.env
cp config/web.env.example config/web.env
```

Set `SITE_ADDRESS` in `config/web.env` to your domain. Set the same database password in `DATABASE_URL` of `api.env`, `migrate.env`, and `worker.env`, and the bucket user from `minio.env` (`MINIO_APP_USER`, `MINIO_APP_PASSWORD`) in the `OBJECT_STORAGE_ACCESS_KEY` and `OBJECT_STORAGE_SECRET_KEY` lines of `api.env` and `worker.env`. Never put the MinIO root user there. Then build the images:

```bash
docker compose -f deploy/compose.yaml build
```

Start the stack:

```bash
docker compose -f deploy/compose.yaml up -d
```

Check it:

```bash
docker compose -f deploy/compose.yaml ps
```

```bash
docker compose -f deploy/compose.yaml logs --no-log-pipe migrate api
```

Stop it (data stays in the volumes):

```bash
docker compose -f deploy/compose.yaml down
```

| Order | Service | Waits for |
|---|---|---|
| 1 | `preflight` | nothing. Fails when an env file has a placeholder password. |
| 2 | `postgres`, `minio` | `preflight` finished |
| 3 | `migrate` | `postgres` healthy. Runs once, then exits. |
| 3 | `minio-init` | `minio` healthy. Runs once, then exits. |
| 4 | `api` | `migrate` and `minio-init` finished, `postgres` and `minio` healthy |
| 4 | `worker` | `migrate` and `minio-init` finished, `postgres` healthy, `minio` started |
| 5 | `web` | `api` healthy |

| Port | Service | Published |
|---|---|---|
| 80, 443, 443/udp (host) | `web` (Caddy) | Yes, on all addresses. Inside the container Caddy listens on 8080, 8443, and 8443/udp. |
| 8787 | `api` | No. Only Caddy reaches it. |
| 5432 | `postgres` | No |
| 9000, 9001 | `minio` | No |

Postgres and MinIO have no published port. To open a database shell:

```bash
docker compose -f deploy/compose.yaml exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

For a local run without a domain, leave `SITE_ADDRESS=localhost` (Caddy makes a test certificate) and set `API_ENV=development`, `WORKER_ENV=development`, and `BALANCE_ENV=development` for compose. Never do that on a server.

### Migrations

| Question | Answer |
|---|---|
| Who runs them? | The one-shot `migrate` service: `node --import tsx src/db/migrate.ts` in the API image. |
| When? | Before `api` and `worker` start. Both wait for `migrate` to finish without error. |
| Two API replicas? | They start after `migrate`. Each still runs the same migration at start, and finds nothing to apply. A race is only possible on a start that has a pending migration, and `migrate` has applied it by then. |
| After an upgrade | `docker compose build`, then `up -d`. Compose runs `migrate` again before the new `api`. |

### The attachment bucket and its user

The API and the worker must not hold the MinIO root login (M3 security review, S13). The one-shot `minio-init` service makes a user for them.

| Step | What `minio-init` does, with the root login of `config/minio.env` |
|---|---|
| 1 | Makes the bucket `MINIO_BUCKET`, when it is missing. MinIO buckets are private until a policy is set, and nothing here sets a public one. |
| 2 | Makes the policy `balance-bucket`. It allows get, put, and delete of objects in that bucket, and list, location, and create for that bucket. Nothing else. |
| 3 | Makes the user `MINIO_APP_USER` with the password `MINIO_APP_PASSWORD`, and attaches the policy. |

| Who | Login |
|---|---|
| `minio`, `minio-init` | Root user and password (`MINIO_ROOT_USER`, `MINIO_ROOT_PASSWORD`). |
| `api`, `worker` | `MINIO_APP_USER` and `MINIO_APP_PASSWORD`, as `OBJECT_STORAGE_ACCESS_KEY` and `OBJECT_STORAGE_SECRET_KEY`. |

The API still asks for the bucket at its start. The policy allows that request, and an existing bucket answers with a conflict, which the API accepts. To change the app password, edit `minio.env`, `api.env`, and `worker.env`, then run `docker compose -f deploy/compose.yaml up -d minio-init api worker`. The init service sets the new password.

**Never run.** No Docker daemon and no MinIO were available, so `minio-init` was never started. `docker compose config -q` passes. If your MinIO image is older than 2023, `mc admin policy create` and `mc admin policy attach` are called `mc admin policy add` and `mc admin policy set`. If you prefer commands by hand, run the same `mc` lines of the service from any shell that holds `mc` and the root login.

## Update the pinned images

F9 asks for images pinned by digest. This is the state:

| Image | Where | Pin | Digest |
|---|---|---|---|
| `node:22-alpine` | `deploy/Dockerfile` (`NODE_IMAGE`) | tag and digest | `sha256:4e5e4d77...` read on 2026-12-05 |
| `caddy:2-alpine` | `deploy/Dockerfile` (`CADDY_IMAGE`) | tag and digest | `sha256:003a9780...` read on 2026-12-05 |
| `postgres:17-alpine` | `deploy/compose.yaml` (`preflight`, `postgres`) | tag and digest | `sha256:f9cf3e1f...` read on 2026-12-05 |
| `quay.io/minio/minio` | `deploy/compose.yaml` (`minio`, `minio-init`) | exact release tag only | Open. Could not be read. |
| GitHub Actions | `.github/workflows/ci.yml` | tag only (`actions/checkout@v4` and others) | Open. The commit SHAs could not be read here: GitHub access to those repositories was refused. |

Notes:

- The digests are the multi-architecture index digests. They were read from a public mirror of Docker Hub, not from your registry.
- The tags `22-alpine`, `2-alpine`, `17-alpine` move to new minor versions. The digest does not. Docker uses the digest.
- The MinIO tag and the registry `quay.io` come from memory of the last public release. Check that the tag exists. MinIO may have stopped publishing images, so you may need to build or choose another S3 store. The health check `mc ready local` also assumes `mc` is in the image.
- Dependabot is set up (`.github/dependabot.yml`): each week it proposes updates for GitHub Actions, npm, Docker, and the compose images. It keeps a digest or a SHA current once one is there.
- To pin an action, read the commit of its tag, for example `gh api repos/actions/checkout/git/ref/tags/v4`, and write `uses: actions/checkout@<full commit SHA> # v4`. If the tag is an annotated tag, read the commit behind it.

To read a digest and pin it:

```bash
docker buildx imagetools inspect node:22-alpine
```

```bash
docker buildx imagetools inspect minio/minio:RELEASE.2025-09-07T16-13-09Z
```

Copy the line `Digest:` into the `image:` or `ARG` line after `@`.

## Passwords

The example files hold placeholder passwords that start with `change-me`. Replace every one of them, also the password inside `DATABASE_URL`. A good way to make one:

```sh
openssl rand -base64 24
```

Two checks stop a start with a placeholder:

- The API refuses to start when `DATABASE_URL` (or `POSTGRES_PASSWORD`, `MINIO_ROOT_PASSWORD`, `OBJECT_STORAGE_SECRET_KEY`) still holds one. `migrate` reads only `DATABASE_URL`, and checks that one. The error names the setting, never the value.
- Compose runs a small `preflight` service first. If an env file still holds a placeholder (also `MINIO_APP_PASSWORD`), it fails and Postgres and MinIO do not start.

For local work only, set `API_ENV=development` for the API and `BALANCE_ENV=development` for compose. Never do that on a server.

## Recurring bill worker

The `worker` service posts recurring bills (D18). It runs from the `balance-worker` image (build it first). It applies the database migrations at start, like the API, after the `migrate` service did.

| Setting in `config/worker.env` | Default | Meaning |
|---|---|---|
| `WORKER_TICK_SECONDS` | `900` | Pause from the end of one tick to the start of the next. |
| `WORKER_BATCH_SIZE` | `100` | Due bills read by one query. A tick reads pages until none is left. |
| `WORKER_HEALTH_FILE` | none | File written after each tick. The compose health check reads its age. |
| `LIMITS_FILE` | `config/limits.json` | The group quota applies to recurring posts like to a push. |
| `WORKER_ENV` | `production` | `development` accepts the placeholder password. |

A bill in another currency than the group base currency posts with the provider rate of its run date (see "Bills in a foreign currency" below).

One tick posts at most 400 missed runs of each bill. The rest post on the next tick. More than one worker can run: a bill is posted by one worker at a time, and a run is never posted twice. The worker stops after the bill it is on when it gets `SIGTERM`. Logs hold codes and counts only, never titles, names, or amounts.

### Exchange rates

The worker also fills a cache of public exchange rates (D12, Frankfurter API version 2, ECB reference rates by default, no key). The API serves it at `GET /v1/rates?from=YYYY-MM-DD&to=YYYY-MM-DD`, so browsers never call the provider. The worker needs outbound HTTPS to the provider host only (`api.frankfurter.dev`, unchanged by version 2). The request holds a date, the base currency (`EUR`), the provider key and, with `RATES_FALLBACK=blend`, a list of currency codes, a fixed User-Agent, and nothing else. The provider sees the server's IP address.

| Setting in `config/worker.env` | Default | Meaning |
|---|---|---|
| `RATES_ENABLED` | `true` | `false`: the worker never contacts the provider. Clients then use manual rates only. |
| `RATES_PROVIDER_URL` | `https://api.frankfurter.dev/v2` | Provider base URL with API version. Must be `https` and must not end in `/v1`: version 1 is deprecated, and a `worker.env` that still has the old URL stops the worker at start with a clear message. |
| `RATES_REFERENCE_PROVIDER` | `ECB` | The one provider whose rates are stored for the currencies it publishes. Frankfurter blends many providers when none is named, and a blend can change for a past day, so the default names the ECB. |
| `RATES_FALLBACK` | `none` | `blend`: also store rates for currencies the reference provider does not publish, from the blended data, once for each day, with the source `frankfurter-blend`. `none`: those currencies have no server rate and clients use a manual rate. |
| `RATES_BACKFILL_DAYS` | `90` | Days of history loaded at start (1 to 365). Weekends and holidays have no rate. |
| `RATES_PUBLISH_UTC` | `16:30` | UTC time after which the latest rates are fetched, once for each day. |

A plausibility band guards the stored table (`rateFetch.maxDailyMoveFactor` in `config/limits.json`, default `1.5`). A quote that moves by more than this factor against the last stored day of its currency is not stored. The worker logs `rate refused` with the currency code and the date, and the previous day stays. A real jump, such as a devaluation, is refused for three days in a row. On the third day the worker accepts the rate as the new reference when the three refused rates agree within the band, and logs `rate band re-anchored`. The worker keeps the refused rates in memory, so a restart restarts the count. To accept a real jump at once, raise the factor, wait for one run, then set it back. Restart the worker after you edit the file.

### Bills in a foreign currency

When a recurring bill is in another currency than the group base currency, the worker reads the stored rates and locks the rate of each run date (D11, D12) before it posts the run. The expense gets that rate with source `provider`, and its base amounts follow section 4.3 of `docs/04-algorithms.md`: the total converts once, then the payer and share lines split the result.

The rule: a run posts only with a final rate (D13). A rate is final when the table has a published day on or after the run date that holds both currencies. The rate used is the one of the run date, or the latest earlier published day within 7 days (weekend, holiday). So a run on a Saturday posts on Monday after the ECB publication, with Friday's rate, and a run today posts after today's publication. Until then the run is not posted, the bill keeps its `next_due`, and the next tick asks again. Later runs of the same bill wait too, so runs post in date order. Waiting is not a failure: the tick log says `recurring run waits for a rate: RATE_PENDING` (or `RATE_TABLE_INVALID` for a stored value that is not a usable rate), and the tick summary counts the bills that wait. With `RATES_ENABLED=false` and no rates in the table, foreign currency bills do not post at all. Base currency bills never wait.

A failed fetch is logged as a code and tried again at the next tick. It never delays the recurring bills. More than one worker can run: rates are stored with idempotent upserts. The read budget for `/v1/rates` is `rate.ratesPerIp` in `config/limits.json`.

## Attachment storage

Attachment files (receipt photos, at most 2 MiB each) live in object storage. The API talks to it through a small port with three adapters. You choose one with `OBJECT_STORAGE_DRIVER` in `config/api.env`.

| Driver | Use it for | Settings |
|---|---|---|
| `s3` (default) | The compose stack with MinIO, or any S3 compatible store. | `OBJECT_STORAGE_ENDPOINT`, `OBJECT_STORAGE_BUCKET`, `OBJECT_STORAGE_REGION`, `OBJECT_STORAGE_ACCESS_KEY`, `OBJECT_STORAGE_SECRET_KEY` |
| `filesystem` | One box with no MinIO. Files go in a folder. Back up this folder with the database. | `OBJECT_STORAGE_PATH` |
| `memory` | Development only. Every file is lost at restart. The API refuses it unless `API_ENV=development`. | none |

For `s3`: set the access key and secret to the bucket user of `config/minio.env` (`MINIO_APP_USER`, `MINIO_APP_PASSWORD`, made by `minio-init`), never to the MinIO root user. With another S3 store, make a user that may use only this bucket. The API makes the bucket at start when it is missing. The secret is read from the environment, signed into requests with SigV4, and never logged or put in an error. The API has no library for this: the signing code is in `apps/api/src/storage/sigv4.ts` and a test checks it against the published AWS examples.

Rules the API applies on every upload (details in `docs/02-architecture.md`, section 9): type WebP or JPEG by magic bytes, at most 2 MiB counted while the body streams, SHA-256 equal to the client's, no EXIF, XMP, or ICC data, at most 1600 px on a side, group and instance quota.

Group delete removes the database rows and every object under the prefix `<groupId>/`. A file that got no `attachment.added` event within 24 hours is an orphan. The worker deletes orphans on every tick with `collectOrphanAttachments` (exported by `@balance/api/store`), one batch at a time, and again while a batch was full. A removed attachment keeps its file, so a rollback can restore it. It goes only with the group.

The worker needs the same `OBJECT_STORAGE_*` settings as the API in `config/worker.env`, and it refuses the placeholder secret unless `WORKER_ENV=development`. The `filesystem` driver works only when the worker sees the same folder as the API.

| Setting in `config/worker.env` | Default | Meaning |
|---|---|---|
| `ATTACHMENT_GC_ENABLED` | `true` | `false`: no clean up, and the object storage settings are not needed. |
| `ATTACHMENT_GC_GRACE_SECONDS` | `86400` | Age after which a file with no event is an orphan (3600 to 2592000). Keep it long: an offline device may send its event late. |
| `ATTACHMENT_GC_BATCH_SIZE` | `100` | Orphans handled by one call (1 to 1000). |
| `ATTACHMENT_GC_MAX_BATCHES` | `20` | Most calls in one tick (1 to 1000). A large backlog is spread over ticks. |

An object store that is down is logged as a code (`attachment clean up failed: StorageError`) and never delays the bills, the rates, or the health file. The clean up opens the store at its first run, so the worker starts even when the store is not up yet. If the store fails while a file is deleted, the ledger row is already gone and the object stays until the group is deleted. The log counts those (`objects not deleted`).

Back up the object store together with the database. A database row without its file shows as "not found" in the app. A file without its row is never served.

## Group delete and retention

A member deletes a group in Settings (D27). The worker deletes a group with no member activity for a long time (O3). Both remove every row and every object under `<groupId>/`, in a fixed order that survives a crash (`docs/02-architecture.md`, section 10).

```mermaid
flowchart LR
  m["Member types the group name"] --> mark["Mark deleted and write tombstone"]
  w["Worker: idle 24 months and warned 30 days"] --> mark
  mark --> files["Delete objects"]
  files --> rows["Delete rows"]
  rows --> again["Delete objects again"]
  again --> row["Delete group row"]
  mark -.->|"from now on"| gone["Every request gets 410 group_deleted"]
```

| Setting in the `retention` section of `config/limits.json` | Default | Meaning |
|---|---|---|
| `enabled` | `true` | `false`: no inactive group is deleted and the API reports no date. Members can still delete a group. |
| `inactiveMonths` | `24` | Months with no member activity before deletion. At least 3. |
| `warningDays` | `30` | Days of warning. The worker deletes only when the warning was recorded at least this long ago. 7 to 365, shorter than `inactiveMonths`. |
| `maxDeletesPerTick` | `20` | Most groups deleted in one tick (unfinished purges first). Most 1000. |
| `maxClockSkewSeconds` | `300` | When the database clock and the worker clock differ by more, the job skips the tick and logs `clock_skew`. Most 86400. |

| Setting in `config/worker.env` | Default | Meaning |
|---|---|---|
| `GROUP_RETENTION_ENABLED` | `true` | `false`: the worker runs no retention job. The job needs the `OBJECT_STORAGE_*` settings, also when `ATTACHMENT_GC_ENABLED=false`. |

What to know:

| Topic | Detail |
|---|---|
| Activity | An accepted event by a member, or "Keep group" in the app. Recurring posts by the worker and reads do not count. |
| Warning | In the last `warningDays` the app shows "This group will be deleted on DATE unless someone adds an entry" with a "Keep group" button. |
| Clock | All times are read from the database clock. A warning time in the future (the clock moved back) is reset to now. |
| Crash or store failure | The group stays marked and answers `410`. The retention job finishes the purge on a later tick. With retention off, the rows and files stay until it runs. |
| Tombstone | The table `deleted_groups` keeps the SHA-256 of the group ID and of the last token, for good. No name, no date. |
| Logs | Codes and counts only, never group IDs or names. |
| Backups | A deleted group stays in old backups until they expire. |

## Operator tool

`balance-admin` is a command-line tool for the person who runs the server. There is no web admin page. It reads the same database settings as the API, never starts the HTTP server, opens one short connection, and exits. It adds convenience, not new access: the operator can already read the database (`docs/06-privacy.md`).

**Not run by the project.** The tool has tests against an in-memory database. It was never run in a container or against a real Postgres. The commands below are not run by the project, like the rest of this file.

Run it in the `api` container, which already holds `DATABASE_URL`, `LIMITS_FILE`, and the object storage settings:

```sh
docker compose -f deploy/compose.yaml exec api node --import tsx src/admin/cli.ts --help
docker compose -f deploy/compose.yaml exec api node --import tsx src/admin/cli.ts groups list
docker compose -f deploy/compose.yaml exec api node --import tsx src/admin/cli.ts groups list --sort activity --inactive-days 90
docker compose -f deploy/compose.yaml exec api node --import tsx src/admin/cli.ts groups list --json --limit 50
docker compose -f deploy/compose.yaml exec api node --import tsx src/admin/cli.ts groups show GROUP_ID
docker compose -f deploy/compose.yaml exec api node --import tsx src/admin/cli.ts stats
docker compose -f deploy/compose.yaml exec api node --import tsx src/admin/cli.ts groups create --name "Flat 12" --currency EUR --member Ana --member Ben --base-url https://balance.example.org
docker compose -f deploy/compose.yaml exec api node --import tsx src/admin/cli.ts groups delete GROUP_ID
docker compose -f deploy/compose.yaml exec api node --import tsx src/admin/cli.ts groups delete GROUP_ID --yes
```

Without a TTY, add `-T` after `exec`. On a machine with Node and the repository, `pnpm --filter @balance/api admin groups list` does the same.

| Command | Result |
|---|---|
| `groups list` | One row per group: ID, name, created date, time of the newest event, members (active/archived), expenses, events, event bytes, file bytes, PIN set, state. `--sort created\|activity\|size\|events`, `--limit N`, `--inactive-days N`, `--json`. It reads in pages, so many groups need little memory. |
| `groups show ID` | The same fields, member names, currencies, counts by event type, open import batches. It prints no expense text, amount, payment detail, or photo. `--events N` prints the last N events as stored JSON, with a warning that this is member data. |
| `groups create` | Makes a group and prints its join link once. It works with both values of `GROUP_CREATION`. `--base-url` is the public address of your site. `--member` is repeated, the first is the creator. `--time-zone` defaults to `UTC`. |
| `groups delete ID --yes` | Deletes a group like a member delete: tombstone, 410 for every client, files and rows removed. Without `--yes` it prints what it would delete and exits with code 5. If the object store is down, the group is still marked deleted and the worker finishes the purge. |
| `stats` | Groups by state, events and bytes against the instance caps, files and bytes against the file cap, groups created per month for 12 months. |

What the tool cannot do:

- It cannot make a join link for an existing group. The server keeps only a hash of the token. Send a new link with `groups create`, or ask a member to rotate the link in the app.
- It never prints token hashes, grant hashes, PIN hashes, or the database URL.
- "State" is `active`, `pending DATE` (in the retention warning period, with the planned date), or `deleting` (marked deleted, purge not finished). A group whose purge ended has no row. `stats` counts its tombstone.

Exit codes: 0 ok, 1 failed, 2 usage or invalid value, 3 configuration, 4 group not found, 5 `--yes` missing, 6 refused because the server is at a cap.

### Only the operator creates groups

By default anyone can create a group in the app. To close that, set this in `config/api.env` and restart the API:

```
GROUP_CREATION=operator
```

| Effect | Detail |
|---|---|
| `POST /v1/groups` | Answers `403 group_creation_closed` before it reads the token or spends a budget. Nothing is stored. |
| The app | Reads `GET /v1/instance`. It hides "Create group" and "Restore from a file" and says: "New groups are created by the person who runs this server. Ask them for a link." An app that has not asked yet shows the form, and shows the same sentence when the server answers 403. |
| Existing groups | Joining, syncing, pushing, exports, delete, and link rotation are unchanged. |
| Restore from a file and the JSON import | Both make a new group with `POST /v1/groups`, so both are refused. The Splitwise import works inside an existing group and is not affected. To restore a file, set `GROUP_CREATION=open`, restart the API, let the member restore, then set it back. |
| Your own groups | `balance-admin groups create` works in both modes. |

## The client IP and the proxy

The API limits requests for each client IP. Behind Caddy, every request reaches the API from Caddy's address. So the API must read the real client address from the `X-Forwarded-For` header that Caddy sets. If it does not, all users share one limit, and one stranger can use it up for everyone.

You tell the API how many proxies sit in front of it with `TRUSTED_PROXY_HOPS` in `config/api.env`:

| Setup | `TRUSTED_PROXY_HOPS` |
|---|---|
| Clients connect to the API directly | `0` |
| Caddy from this repository, facing the internet (the default) | `1` |
| A CDN or load balancer, then Caddy | `2` (and Caddy must trust that proxy) |

How it works. Each proxy adds the address of the peer it saw. With N hops, the API takes the entry that is N places from the right end of the header. Entries further left can be written by the client, so they are never used. The shipped Caddyfile sets the header itself with `header_up X-Forwarded-For {remote_host}`, so a header sent by a client is thrown away.

Rules that keep this safe:

- The API must be reachable only through the proxy. Do not publish the API port (compose does not). If a client can reach the API directly, it can write any address in the header and dodge the per-IP limits.
- A wrong number gives wrong limits. Too low: users get the address of a proxy and share limits. Too high: the API reads an entry that the client wrote.
- If the header has fewer entries than the hop count, the API falls back to the socket address.

The API refuses to start when `API_HOST` is not a loopback address (for example `0.0.0.0`) and `TRUSTED_PROXY_HOPS` is `0`, because that is the setup where a proxy is most likely forgotten. If clients really connect to the API directly, set `API_ACK_NO_PROXY=true` to say so.

`TRUST_PROXY=true` still works as an old name for one hop. Prefer `TRUSTED_PROXY_HOPS`.

## Limits

`config/limits.json` is JSON, so notes inside it are keys that start with an underscore. Limits live in memory. They reset when the API restarts. The file explains each key. Short summary:

| Limit | What it protects | Who can feel it |
|---|---|---|
| `authFailure` | Slows token guessing. Counts only requests whose token is wrong or missing. | Only the sender of bad requests. A request with a valid token is never refused by it. |
| `groupCreate` | Group creation for each IP. | People behind one shared IP share it. It only blocks making new groups. |
| `groupCreateGlobal` | Group creation for the whole server. | Needs many addresses to use up. Only blocks new groups. |
| `pushPerIp`, `pullPerIp` | A flood from one IP. | People behind one shared IP, and only holders of a valid link. |
| `pushPerGroup`, `pullPerGroup` | A flood on one group. | Members of that group. Any holder of the link can use it up. This is by design. |
| `maxInstanceGroups` | Number of groups on the server. Exact. | New groups get `413 instance_full`. |
| `maxInstanceStorageBytes` | Counted event bytes on the server. Approximate (read every 30 seconds). | New groups and pushes that add events get `413 instance_full`. Uploads, reads, and downloads keep working. |
| `maxInstanceAttachmentBytes` | Attachment file bytes on the server. Approximate (read every 30 seconds). | A new attachment file gets `413 instance_full`. Pushes, reads, and downloads keep working. |
| `pinAttemptPerIp`, `pinAttemptPerGroup` | Wrong group PIN entries. A right PIN gives its token back. | Holders of the link who try PINs. A device that holds a PIN grant never needs it to sync. |
| `pinCheckPerIp`, `pinCheckPerGroup` | Slow PIN hash work. Every unlock, PIN set, change, or removal uses one token, right PIN or wrong. Nothing gives it back. | Devices that enter a PIN. Sync of a device that holds a grant never uses it. A link rotation refills the group budget. |
| `pinHashSlots` | Memory and CPU: PIN hashes that run at once (`running`, 32 MiB each) and PIN requests that may wait (`queued`). | Over both, a PIN request gets `429` at once, before any hash runs. |
| `uploadPerIp`, `uploadPerGroup` | Attachment uploads. Buckets of their own, never the push buckets, so a burst of photos cannot stop sync. | Members who upload many photos at once get `429`. Sync keeps working. |
| `maxAttachmentsPerGroup`, `maxAttachmentBytesPerGroup` | Files and bytes of attachments in one group (500 files, 50 MiB). | That group gets `413 quota_exceeded` for a new file. A repeat of a stored file still gets `200`. |
| `maxPinGrantsPerGroup` | Rows of PIN grants in one group. | At the cap, a new unlock drops the oldest grant. That device enters the PIN again. |
| `stream` section | Open live update streams and stream opens (see "Live updates" below). | Over a cap a device gets `429` and pulls every 60 s instead. Pulls never feel it. |
| `maxTrackedKeys` | Memory of every budget. | Most budgets forget the least recently used key. The four PIN budgets never forget a key in use: when full, a new key gets `429` until one refills. |

| `groupDeletePerGroup`, `groupDeletePerIp` | Group delete requests (5 an hour for each group, 10 an hour for each IP). Buckets of their own. A wrong group name uses a token too. | Only a holder of a valid link who tries to delete many times. |
| `upload` section | Attachment bodies held in memory at once (see the table below). | Over a slot cap an upload gets `429` before any byte is read. The app tries again later. |
| `retention` section | Inactive groups (O3, see "Group delete and retention" below). | Groups with no member activity for 24 months. |

| Setting in the `upload` section of `config/limits.json` | Default | Meaning |
|---|---|---|
| `maxInFlight` | `8` | Attachment bodies in flight in one API process. With 2 MiB each, about 16 MiB of memory. |
| `maxInFlightPerIp` | `2` | Bodies in flight for each client IP (an IPv4 address or an IPv6 /64). The web app uploads one file at a time. |
| `bodyDeadlineSeconds` | `20` | Most seconds to receive one body after it got a slot. A slower body gets `408 attachment_timeout`. Most 300. |
| `busyRetrySeconds` | `3` | `Retry-After` of a `429` for a full slot. Most 3600. |

Set `maxInstanceStorageBytes` and `maxInstanceAttachmentBytes` so that the two together stay below the size of your disk. Counted bytes are an estimate of disk use, not an exact count. A full file store refuses uploads only, so people can still add and sync expenses.

### Request timeouts

| Setting in `config/api.env` | Default | Meaning |
|---|---|---|
| `API_REQUEST_TIMEOUT_SECONDS` | `30` | Most time for a whole request, body included. A slow body cannot hold a request open. |
| `API_HEADERS_TIMEOUT_SECONDS` | `30` | Most time to receive the request headers. Not above the request timeout. |

A push is also checked again under the group row lock, so a request whose body arrives after a link rotation or a PIN change stores nothing.

These timeouts cover receiving a request. They do not end a live update stream: a stream is a GET with no body. Streams end by their own rules below.

## Live updates (Server-Sent Events)

Each open app holds one stream: `GET /v1/groups/{id}/stream` (D08). It sends only the new head seq of the group. The device then pulls the events. Details and a diagram are in `docs/02-architecture.md` section 8.6.

```mermaid
flowchart LR
  dev["Devices"] -->|"stream, head seq only"| api["API process"]
  dev -->|"pull events"| api
  api -->|"one LISTEN connection"| pg[("Postgres")]
  worker["Worker"] -->|"append with NOTIFY"| pg
  api -->|"push with NOTIFY"| pg
```

| Setting in the `stream` section of `config/limits.json` | Default | Meaning |
|---|---|---|
| `maxPerGroup` | `50` | Open streams for one group |
| `maxPerIp` | `20` | Open streams for one client IP |
| `maxPerInstance` | `2000` | Open streams for one API process |
| `openPerIp` | `60` in `60` s | Stream opens for one client IP. Its own bucket: it never uses the pull budget. |
| `heartbeatSeconds` | `25` | A comment line that keeps idle streams alive through proxies |
| `recheckSeconds` | `30` | Each stream checks its token and PIN grant again this often |
| `pollSeconds` | `2` | Head reads while the notice connection to Postgres is down |
| `retrySeconds` | `3` | Retry hint sent to devices |
| `busyRetrySeconds` | `30` | `Retry-After` of a `429` for a full cap |
| `maxLifetimeSeconds` | `3600` | The API closes a stream after this long. The device opens a new one. |

What to know:

| Topic | Detail |
|---|---|
| Full cap | The API answers `429`. The device pulls every 60 s instead. Sync never stops. |
| New link or PIN | Open streams of the group close at once. Those devices show "link no longer valid" or ask for the PIN. |
| Database connections | Each API process uses one extra Postgres connection for `LISTEN`. If it drops, the API polls heads every `pollSeconds` and connects again. |
| Caddy | The shipped Caddyfile flushes `/v1` at once (`flush_interval -1`) and does not compress the stream. Keep both if you change it. |
| Another proxy or a CDN | It must not buffer `text/event-stream` and must allow a request to stay open for `maxLifetimeSeconds`. Many CDNs cut idle requests after 100 s. The heartbeat keeps the stream busy. |
| Shutdown or reload | The API closes every stream. Devices reconnect after `retrySeconds`, with backoff if it keeps failing. |
| Many people behind one IP | Raise `maxPerIp`. Each open app with a visible tab holds one stream. |

## Receipt scan (optional, your own GPU)

The scan reads a receipt photo with a vision model that runs on your own GPU (decision D20). The photo goes to the runtime and nowhere else. There is no hosted service, no third party key, and no default address.

```mermaid
flowchart LR
  app["App"] -->|"photo, HTTPS"| caddy["Caddy"]
  caddy --> api["API (one process)"]
  api -->|"photo, internal network"| rt["scan-runtime<br/>Ollama on your GPU"]
  rt -->|"items, tax, tip, total"| api
  api -->|"draft after the poll"| app
```

| Fact | Detail |
|---|---|
| Status | **Never run.** No GPU and no Docker daemon were available when the overlay was written. `docker compose config` parses it. The scan code ran only against fake runtimes. |
| Model | `config/scan.env.example` names `qwen2.5vl:7b` as a starting point for a consumer GPU. It was not chosen by a test. Run the evaluation below on your own receipts and change `SCAN_MODEL`. |
| Off by default | No `SCAN_RUNTIME_URL` means the scan is off. The scan routes answer `404` and `GET /v1/scan/status` says `{"enabled":false}`. The app hides the button. |
| Where jobs live | In the memory of the API process. Never in the database, object storage, or a log. A restart loses the jobs that run, and the app shows a failed scan. |
| **One API process** | A job exists only in the process that took it. With two API processes, a poll can reach the other one and get `404`. Run one API process, or make the proxy send one client to one process (sticky routing by client IP or by the `Authorization` header). The scan has no shared queue. The shipped compose stack runs one `api` service. Do not scale it with `--scale api=2` while the scan is on. |
| Network | The runtime has no auth and an open management API (pull, create, delete a model). It sits on its own `scan` network, which only `api` and `scan-runtime` join. Postgres, MinIO, the worker, and `migrate` cannot reach it. The runtime has `mem_limit` (`SCAN_MEM_LIMIT`, default 16g) and `pids_limit` (`SCAN_PIDS_LIMIT`, default 512). Not tuned on a real GPU. |
| **Pin the image digest** | The overlay uses the version tag `ollama/ollama:0.12.6`, not `latest`. The digest could not be resolved where the overlay was written, so **you must pin it**: `docker pull ollama/ollama:0.12.6`, then `docker inspect --format '{{index .RepoDigests 0}}' ollama/ollama:0.12.6`, then set `SCAN_RUNTIME_IMAGE=ollama/ollama:0.12.6@sha256:<digest>` for the compose command. |
| Image size | The API takes at most 2 MiB a photo by default (`scan.maxImageBytes`). Do not set it above 3,000,000. By default this provider reads one photo a scan. See `SCAN_LOCAL_MAX_PHOTOS` below. |

### Start the scan

You need an NVIDIA GPU, the NVIDIA driver, and the NVIDIA Container Toolkit on the host. Check the driver:

```bash
nvidia-smi
```

Copy the template. It is already set to the overlay service and to the starting model:

```bash
cp config/scan.env.example config/scan.env
```

Start the stack with the overlay:

```bash
docker compose -f deploy/compose.yaml -f deploy/compose.scan.yaml up -d
```

Pull the model into the volume `scanmodels`. Use the name from `SCAN_MODEL`. The runtime needs outbound internet for this step only:

```bash
docker compose -f deploy/compose.yaml -f deploy/compose.scan.yaml exec scan-runtime ollama pull qwen2.5vl:7b
```

Then cut the route out: restart with the `scan` network internal, so the runtime has no way to the internet. Use the same `SCAN_RUNTIME_IMAGE` as before:

```bash
SCAN_NETWORK_INTERNAL=true docker compose -f deploy/compose.yaml -f deploy/compose.scan.yaml up -d
```

To pull another model later, start again without that variable, pull, and set it again. Changing `internal` may make Compose recreate the network. The models stay in the volume `scanmodels`. This was not tested.

Check that the model is there and that it runs on the GPU:

```bash
docker compose -f deploy/compose.yaml -f deploy/compose.scan.yaml exec scan-runtime ollama list
```

```bash
docker compose -f deploy/compose.yaml -f deploy/compose.scan.yaml exec scan-runtime nvidia-smi
```

Check that the API has the scan on. The log shows `receipt scan is on`, and the status route answers `enabled: true`:

```bash
docker compose -f deploy/compose.yaml -f deploy/compose.scan.yaml logs --no-log-pipe api
```

```bash
curl -s https://your.domain.example/v1/scan/status
```

Turn the scan off again by starting the stack without the overlay:

```bash
docker compose -f deploy/compose.yaml up -d --remove-orphans
```

### Settings

| Where | Key | Default | Meaning |
|---|---|---|---|
| `config/scan.env` | `SCAN_RUNTIME_URL` | none | Base URL of the OpenAI-compatible API, with `/v1`. The scan is on only when it is set. Only an operator can set it: no request can change it. |
| `config/scan.env` | `SCAN_MODEL` | none | Model name. Required with the URL. |
| `config/scan.env` | `SCAN_API_KEY` | none | Optional Bearer key for a runtime that checks one. Ollama needs none. |
| `config/scan.env` | `SCAN_LOCAL_MAX_PHOTOS` | `1` | Photos of one receipt that the local runtime reads in one chat request (1 to 12, never more than `scan.maxPhotos`). **Untested on a real GPU.** Small local models often read one image best. Raise it only after you ran the evaluation below on your own long receipts with several photos and the result is better than with one. |
| `config/scan.env` | `SCAN_TIMEOUT_SECONDS` | `90` | Most seconds for one scan. Then the job is `failed` with `timeout`. |
| `config/scan.env` | `SCAN_CONCURRENCY` | `1` | Scans that run at once. One for one consumer GPU. |
| `config/scan.env` | `SCAN_QUEUE_LENGTH` | `8` | Scans that may wait. A new scan over it gets `503 scan_busy`. |
| `config/scan.env` | `SCAN_RESPONSE_FORMAT` | `json_schema` | `none` never asks the runtime for structured output. |
| `config/limits.json` `scan` | `perGroupPerDay` | `20` | Scans for each group in a day. Over it: `429 scan_quota_exceeded`. In memory, resets on restart. |
| `config/limits.json` `scan` | `perIp` | `20` in `3600` s | Scan requests for each client IP: `429 rate_limited`. |
| `config/limits.json` `scan` | `maxActiveJobsPerIp`, `maxActiveJobsPerGroup` | `1`, `2` | Jobs that wait or run for each client IP key (IPv4 address, or IPv6 /56) and for each group: `429 rate_limited`. |
| `config/limits.json` `scan` | `gpuSecondsPerIp` | `600` in `3600` s | Run time on the scan runtime for each client IP key: `429 rate_limited`. |
| `config/limits.json` `scan` | `maxImageBytes`, `maxImageSide`, `maxImagePixels` | 2 MiB, 4096, 8,000,000 | Limits of each photo. |
| `config/limits.json` `scan` | `maxPhotos`, `maxTotalImageBytes` | `12`, 12,000,000 | Photos in one scan, and their bytes together. The local runtime reads one photo unless `SCAN_LOCAL_MAX_PHOTOS` is raised. More photos than the provider takes: `422 scan_too_many_photos`. |
| `config/limits.json` `scan` | `apiImagesPerIp`, `apiImagesPerGroup` | `60`, `120` in `3600` s | Hosted provider only: photos sent to the provider for each client IP key and for each group. One token a photo: `429 rate_limited`. |
| `config/limits.json` `scan` | `maxInFlight`, `maxInFlightPerIp`, `bodyDeadlineSeconds` | `4`, `1`, `20` | Image bodies read at once, and the body deadline. |
| `config/limits.json` `scan` | `jobTtlSeconds`, `maxRetainedJobs` | `600`, `200` | A job is deleted this long after it was made, if no one read it. |

The API refuses to start if `SCAN_MODEL` or another scan key is set with no `SCAN_RUNTIME_URL`. Restart `api` after you edit either file.

### Reasons that a scan fails

The app polls the job and shows a fixed text for the reason. No text of the model or the runtime reaches the app.

| Reason | Meaning | What to check |
|---|---|---|
| `runtime_unavailable` | The API could not reach the runtime. The scan is not counted for the group. | Is `scan-runtime` running? Is the URL right? |
| `runtime_error` | The runtime answered with an error. | `docker compose logs scan-runtime`. Is the model pulled? Does the GPU have memory? |
| `timeout` | The scan ran past `SCAN_TIMEOUT_SECONDS`. | The first scan loads the model and is slow. Raise the timeout or use a smaller model. |
| `bad_output` | The answer was not the expected JSON. | Try another model, or run the evaluation. |
| `response_too_large` | The runtime sent more than 256 KiB. | A model that does not stop. Try another model. |
| `internal` | The API failed on its own. | The API log. |

The API log has one line for each failed job with the reason, and sometimes a fixed detail word: `scan job failed: timeout` or `scan job failed: runtime_error (auth)`. It never holds an image, an answer, a provider message, or a key.

### Choose a model: the evaluation

`tests/eval` sends a folder of receipt images to the runtime and prints a table of how many items, taxes, tips, and totals each model got right. **It was never run against a model.** Its scoring has unit tests only.

The runtime has no published port. For the run, publish it on the loopback of the host only. Save this as `deploy/compose.scan-eval.yaml` (do not commit it) and remove it afterwards:

```yaml
services:
  scan-runtime:
    ports:
      - '127.0.0.1:11434:11434'
```

```bash
docker compose -f deploy/compose.yaml -f deploy/compose.scan.yaml -f deploy/compose.scan-eval.yaml up -d scan-runtime
```

Pull each model that you want to compare:

```bash
docker compose -f deploy/compose.yaml -f deploy/compose.scan.yaml exec scan-runtime ollama pull gemma3:12b
```

Put your receipt images in a folder. Each `name.jpg`, `name.png`, or `name.webp` needs a `name.expected.json` next to it. The format is in `tests/fixtures/receipts/images`. Then run, from the repository root on a machine with `pnpm install` done:

```bash
SCAN_RUNTIME_URL=http://127.0.0.1:11434/v1 pnpm --filter @balance/eval eval -- --dir tests/fixtures/receipts/images --models qwen2.5vl:7b,gemma3:12b
```

The three images in the fixtures are synthetic and tiny. They only show the format. Use your own receipts for a real choice, and never commit them. When you are done, set `SCAN_MODEL` in `config/scan.env`, then remove the temporary file:

```bash
rm deploy/compose.scan-eval.yaml
```

```bash
docker compose -f deploy/compose.yaml -f deploy/compose.scan.yaml up -d
```

## Receipt scan with the Claude API (optional, hosted)

Instead of your own GPU, the scan can use the hosted Claude API of Anthropic. It is off by default. It reads up to 12 photos of one long receipt in one scan.

**The receipt photos leave your server.** They go to Anthropic over HTTPS for each scan that a person starts with "Read on the server". A receipt can show personal data, such as a shop address, a date and time, and the last digits of a card. Tell the people of your groups before you turn it on, and read docs/06-privacy.md. The on-device reader stays the default of the app (D33).

```mermaid
flowchart LR
  app["App"] -->|"photos, HTTPS"| caddy["Caddy"]
  caddy --> api["API (one process)"]
  api -->|"photos, HTTPS"| claude["api.anthropic.com"]
  claude -->|"items, tax, tip, total"| api
  api -->|"draft after the poll"| app
```

| Fact | Detail |
|---|---|
| Status | **Never called.** No key was available. The adapter ran only against a fake `fetch`. Run the live check below once before you rely on it. |
| Network | The `api` container needs outbound HTTPS to `api.anthropic.com` (port 443). It has it through the `edge` network. If your host or firewall blocks outbound traffic, allow that one host. |
| No GPU | It needs no GPU, no `deploy/compose.scan.yaml` overlay, no `config/scan.env`, and no `scan` network. Start the stack without the overlay. |
| One provider | Set the keys of one provider only. The API refuses to start with `SCAN_PROVIDER=anthropic` and a `SCAN_RUNTIME_URL`, or with any other key of the local runtime. |
| The key | `ANTHROPIC_API_KEY` in `config/api.env`. The API reads it at start and sends it in one header to `api.anthropic.com` and nowhere else. It is never logged, never in an error, and never sent to an app. Never commit `config/api.env`. |
| Fixed address | The provider address is fixed in the code. Only `API_ENV=development` may change it, for tests. Redirects are refused. |
| What is kept | Nothing new. The photos and the answer are in the memory of the API process during the job only, as with the local runtime. |
| Cost | Each photo is billed by Anthropic. The photo budgets below cap the photos for each IP key and each group. The group quota and the active job caps still apply. |
| Retries | A `429`, `5xx`, or `529` (overloaded) answer gets one more try after a short wait (at most 10 s). Any other error gets none. |

### Turn it on

Add these lines to `config/api.env` (the template has them, commented):

```bash
SCAN_PROVIDER=anthropic
ANTHROPIC_API_KEY=your-key
```

Restart the stack without the scan overlay:

```bash
docker compose -f deploy/compose.yaml up -d --remove-orphans
```

The log shows `receipt scan is on (anthropic, model claude-haiku-5-5)`. The status route answers `"provider":"anthropic"` and `"max_photos":12`:

```bash
curl -s https://your.domain.example/v1/scan/status
```

To turn it off, remove `SCAN_PROVIDER` and the other scan keys from `config/api.env` and restart `api`.

### Settings of the hosted provider

| Where | Key | Default | Meaning |
|---|---|---|---|
| `config/api.env` | `SCAN_PROVIDER` | none | `anthropic` for this provider. `ollama` for the local runtime. Unset: the local runtime when `SCAN_RUNTIME_URL` is set, else the scan is off. |
| `config/api.env` | `ANTHROPIC_API_KEY` | none | Required. At most 512 printable characters, no spaces. |
| `config/api.env` | `SCAN_ANTHROPIC_MODEL` | `claude-haiku-5-5` | The model. |
| `config/api.env` | `SCAN_ANTHROPIC_MAX_TOKENS` | `16000` | Most output tokens of one answer, 1024 to 32000. A cut answer fails as `response_too_large`. |
| `config/api.env` | `SCAN_ANTHROPIC_TIMEOUT_SECONDS` | `60` | Most seconds of one request, each try. At most `SCAN_TIMEOUT_SECONDS`. |
| `config/api.env` | `SCAN_ANTHROPIC_BASE_URL` | none | Tests only. Needs `API_ENV=development`. |
| `config/api.env` | `SCAN_TIMEOUT_SECONDS`, `SCAN_CONCURRENCY`, `SCAN_QUEUE_LENGTH`, `SCAN_RESPONSE_FORMAT` | `90`, `1`, `8`, `json_schema` | As for the local runtime. The job time limit holds both tries and the wait. |
| `config/limits.json` `scan` | `maxPhotos`, `maxTotalImageBytes` | `12`, 12,000,000 | Photos in one scan and their bytes together. `maxTotalImageBytes` is at most 20,000,000. |
| `config/limits.json` `scan` | `apiImagesPerIp`, `apiImagesPerGroup` | `60`, `120` in `3600` s | Photos sent to the provider for each IP key and each group. Each must be at least `maxPhotos`, or the API refuses to start. |
| `config/limits.json` `scan` | `maxImageSide` | `4096` | Must be at most 8000 for this provider. |

`gpuSecondsPerIp` is not used by this provider. The photo budgets take its place. Caddy lets a scan upload be up to 21 MB (the largest `maxTotalImageBytes` plus the form). Every other `/v1` body keeps the 3 MB limit.

### How the app sends several photos

One photo is the raw image body, as before. Several photos are one `multipart/form-data` body with one part named `photo` for each photo, top of the receipt first, each with its own `Content-Type` (`image/jpeg`, `image/png`, or `image/webp`). The API checks each photo as it checks one. The local runtime answers `422 scan_too_many_photos` to more than one photo. `GET /v1/scan/status` gives `provider`, `max_photos`, and `max_total_image_bytes`.

### Failure details of the hosted provider

The app sees the reason only. The API log adds a fixed detail word.

| Reason (detail) | Meaning | What to check |
|---|---|---|
| `runtime_error` (`auth`) | The provider refused the key (401). | The key in `config/api.env`. |
| `runtime_error` (`forbidden`) | The key may not use the model or the API (403). | The account and the model name. |
| `runtime_error` (`request_refused`) | Any other 4xx, for example a photo the provider does not take. | The model name. The photo size limits. |
| `runtime_unavailable` (`rate_limited`, `overloaded`, `server`) | 429, 529, or 5xx, also after the one retry, or a `retry-after` over 10 s. The scan is not counted for the group. | The rate limits and the status of the provider. |
| `runtime_unavailable` (`network`) | No answer: DNS, TLS, or a blocked outbound route. | Outbound HTTPS from `api` to `api.anthropic.com`. |
| `timeout` (`request_timeout`) | One request ran past `SCAN_ANTHROPIC_TIMEOUT_SECONDS`. | Raise it, up to `SCAN_TIMEOUT_SECONDS`. |
| `bad_output` (`refusal`, `empty`, `stop_reason`) | The model refused, gave no text, or stopped for another reason. | Usually a photo that is not a receipt. |
| `response_too_large` (`max_tokens`) | The answer was cut at `SCAN_ANTHROPIC_MAX_TOKENS`. | Raise it, or scan fewer photos. |

### Live check and evaluation

The unit tests never call the provider. One opt-in test sends a synthetic drawn receipt (no real receipt, no personal data), once as one photo and once as two overlapping photos. Each run is billed:

```bash
SCAN_LIVE_TEST=1 ANTHROPIC_API_KEY=your-key pnpm vitest run --project @balance/api apps/api/test/scan/anthropic-live.test.ts
```

To score the provider on your own receipt photos, put them in the git-ignored folder `tests/eval/local-receipts/costco-uk`, in top-to-bottom name order, and run the script below. It sends all photos as one scan and compares the draft with `packages/core/test/receipt/fixtures/uk-warehouse.truth.json`, with the same metrics as the on-device reader. With no key or no folder it prints a note and stops. It never copies the photos, but running it sends them to Anthropic:

```bash
ANTHROPIC_API_KEY=your-key pnpm --filter @balance/eval claude-receipts
```

Use `--dir` and `--truth` for another folder and truth file. Each photo must be at most 5 MB.

## On-device reader files

The app reads receipts on the phone (D33). The build puts the reader files in `/ocr/` of the web root, in one folder per version: `/ocr/ppocrv4-en-1-ort1.31.1/` for PaddleOCR (about 21 MB) and `/ocr/7.0.0/` for Tesseract (about 7 MB). They are not in the service worker precache. A phone downloads one set at its first scan.

| Fact | Detail |
|---|---|
| Caddy | `handle /ocr/*` serves them with `Cache-Control: public, max-age=31536000, immutable`. Caddy sends `.mjs` as JavaScript and `.wasm` as `application/wasm`. Nothing to set. |
| Transfer | The `encode` rule packs the 14.8 MB WebAssembly to about 3.8 MB. The first PaddleOCR download is about 10 MB on the wire. |
| Headers | No new header. The CSP already allows `'wasm-unsafe-eval'` and same origin workers. The reader runs one thread: `Cross-Origin-Embedder-Policy` is not sent. |
| Another server | Serve the same folder with the same types and cache header. A wrong `.wasm` or `.mjs` type stops PaddleOCR, and the app falls back to Tesseract. |

## Same origin only

The web app and the API must share one origin. The Caddyfile does this: it serves the app and sends `/v1` to the API. The CSP allows `connect-src 'self'`, and the API has no CORS setting. A setup with the API on another domain is not supported. The API refuses to start if `CORS_ALLOWED_ORIGINS` is set.

## Errors that a client can see on a full server

| Status and code | Meaning |
|---|---|
| `413 batch_too_large` | This request is too big. Send fewer events at once. |
| `413 quota_exceeded` | This group has reached its own limit (events, or attachment files). |
| `403 group_creation_closed` | This server lets only its operator create groups (`GROUP_CREATION=operator`). |
| `413 instance_full` | The whole server is full. Try later or tell the operator. |
| `429 rate_limited` | Too many requests. Wait for `Retry-After` seconds. |
| `503 storage_unavailable` | The object store did not answer. The upload can be sent again. |
| `503 scan_busy` | The scan queue is full. Wait for `Retry-After` seconds. |
| `429 scan_quota_exceeded` | This group used its scans for the day. Wait for `Retry-After` seconds. |
| `410 group_deleted` | The group was deleted. The app removes it from the device. |
