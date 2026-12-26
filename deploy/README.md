# Run a Balance server

This is the operator guide: how to run Balance for your own groups. It starts with a quick start that ends with your first group. The reference follows.

This guide uses Docker Compose, on any system with Docker and Compose v2. On NixOS, use the packages and the NixOS module in [Altirix/nix-packages](https://github.com/Altirix/nix-packages) instead. Its `balance/README.md` explains them. The [quick start on NixOS](#quick-start-on-nixos) below repeats the few commands you need first.

The stack has one public service, Caddy, which serves the web app and sends `/v1` to the API. The API, the worker, and PostgreSQL have no published port. Attachment files live in the volume `files`, which the API and the worker share.

```mermaid
flowchart LR
  user["Phones and browsers"] -->|"HTTPS 443"| web["web: Caddy"]
  web -->|"/v1"| api["api"]
  api --> pg[("postgres")]
  api --> files[("volume files")]
  worker["worker"] --> pg
  worker --> files
  worker -->|"HTTPS, daily rates"| rates["Frankfurter"]
```

| Part | Sections |
|---|---|
| Get started | [Quick start](#quick-start), [Operator tool: create and manage groups](#operator-tool-create-and-manage-groups) |
| Before you rely on it | [Status](#status), [First deploy checklist](#first-deploy-checklist), [Backups and updates](#backups-and-updates) |
| The stack | [Stack reference](#stack-reference): services, ports, files, local runs |
| Settings | [Passwords](#passwords), [The client IP and the proxy](#the-client-ip-and-the-proxy), [Same origin only](#same-origin-only) |
| Receipt readers | [On-device reader files](#on-device-reader-files) (the default), [Receipt scan with the Claude API](#receipt-scan-with-the-claude-api-optional-hosted), [Receipt scan with an OpenAI-compatible endpoint](#receipt-scan-with-an-openai-compatible-endpoint-optional) |
| Parts of the stack | [Images](#images), [Migrations](#migrations), [Update the pinned images](#update-the-pinned-images), [Recurring bill worker](#recurring-bill-worker), [Attachment storage](#attachment-storage), [Moving from the old MinIO service](#moving-from-the-old-minio-service), [Live updates](#live-updates-server-sent-events) |
| Limits and retention | [Limits](#limits), [Group delete and retention](#group-delete-and-retention) |
| Troubleshooting | [Errors that a client can see](#errors-that-a-client-can-see-on-a-full-server), [Reasons that a scan fails](#reasons-that-a-scan-fails), [Failure details of the hosted provider](#failure-details-of-the-hosted-provider), [exit codes of the operator tool](#list-inspect-and-delete-groups) |

## Quick start

These steps start the stack with Docker Compose and make your first group. The project has not built these images or started this stack yet. Expect to fix small things on the first build. [Status](#status) lists what was run.

**1. Get the code.** Run every later command from the repository root.

```bash
git clone https://github.com/Altirix/balance.git
cd balance
```

**2. Copy each settings template to its real name.**

```bash
cp config/postgres.env.example config/postgres.env
cp config/api.env.example config/api.env
cp config/migrate.env.example config/migrate.env
cp config/worker.env.example config/worker.env
cp config/web.env.example config/web.env
```

**3. Set your domain and the passwords.** Make each password with `openssl rand -base64 24` (see [Passwords](#passwords)).

| Setting | Where |
|---|---|
| Your domain | `SITE_ADDRESS` in `web.env` |
| Database owner password | `POSTGRES_PASSWORD` in `postgres.env`, and the same password inside `DATABASE_URL` of `migrate.env` |
| Database app password | `APP_DB_PASSWORD` in `postgres.env`, and the same password inside `DATABASE_URL` of `api.env` and `worker.env`. See [Database roles](#database-roles). |
| Who may create groups | `GROUP_CREATION` in `api.env`: `open` (the default) or `operator`. See [Only the operator creates groups](#only-the-operator-creates-groups). |

**4. Build the images and start the stack.**

```bash
docker compose -f deploy/compose.yaml build
docker compose -f deploy/compose.yaml up -d
```

**5. Check it.** The long running services must read `healthy`. Wait up to two minutes.

```bash
docker compose -f deploy/compose.yaml ps
docker compose -f deploy/compose.yaml logs --no-log-pipe migrate api
```

**6. Create the first group.** Use your own group name, currency, member names, and site address:

```bash
docker compose -f deploy/compose.yaml exec api node --import tsx src/admin/cli.ts groups create --name "Flat 3" --currency GBP --member Ana --member Ben --base-url https://balance.example.org
```

The tool prints the join link once. Copy it and send it to the members. They open it and pick their name. The [user guide](../docs/guide/README.md) shows them the rest.

With `GROUP_CREATION=open`, people can also create groups themselves on the start page of your site.

For a careful first deploy, with a check after each step and a backup drill, follow the [First deploy checklist](#first-deploy-checklist).

### Use the release images

Each [release](https://github.com/Altirix/balance/releases) holds the three images as files, so step 4 of the quick start does not need to build them. Get the code of the same tag in step 1, with `git switch --detach v0.2`. Then, instead of step 4:

```bash
VERSION=0.2
for image in api worker web; do
  curl -fLO "https://github.com/Altirix/balance/releases/download/v$VERSION/balance-$image-$VERSION.docker.tar.gz"
done
curl -fLO "https://github.com/Altirix/balance/releases/download/v$VERSION/SHA256SUMS-$VERSION.txt"
sha256sum --check --ignore-missing "SHA256SUMS-$VERSION.txt"
for image in api worker web; do docker load --input "balance-$image-$VERSION.docker.tar.gz"; done
BALANCE_VERSION=$VERSION docker compose -f deploy/compose.yaml up -d
```

Set `BALANCE_VERSION` for every later `docker compose` command too, or put it in a `.env` file beside `deploy/compose.yaml`.

The checksums show a download is complete. To check that a file was built by this repository's Release workflow on `main`, with the [GitHub CLI](https://cli.github.com/):

```bash
gh attestation verify "balance-api-$VERSION.docker.tar.gz" --repo Altirix/balance \
  --signer-workflow Altirix/balance/.github/workflows/release.yml --source-ref refs/heads/main
```

With `--repo` alone, a file signed by any workflow of the repository, on any branch, passes. A release made from a pushed tag was built on the tag: use `--source-ref "refs/tags/v$VERSION"` for it.

Each release also holds a CycloneDX SBOM of each image (`balance-<image>-<version>.sbom.cdx.json`) and the licences of the production dependencies (`licences-<version>.md`).

### Quick start on NixOS

Import `nixosModules.balance` from [Altirix/nix-packages](https://github.com/Altirix/nix-packages). Its `balance/README.md` has the flake input, a minimal host configuration, and every `services.balance.*` option. The options you set first:

| Option | Meaning |
|---|---|
| `services.balance.enable` | `true` |
| `services.balance.domain` | The public host name, for example `balance.example.org`. Caddy gets a certificate for it. |
| `services.balance.groupCreation` | `"open"` (the default) or `"operator"`. The same as `GROUP_CREATION`. |

After `nixos-rebuild switch`, create the first group. `balance-admin` is on the system path. Run it with `sudo`: it starts a short unit as the service user, with the API's settings.

```sh
sudo balance-admin groups create --name "Flat 3" --currency GBP --member Ana --member Ben
```

## Operator tool: create and manage groups

`balance-admin` is a command-line tool for the person who runs the server. There is no web admin page. It reads the same database settings as the API, never starts the HTTP server, opens one short connection, and exits. It adds convenience, not new access: the operator can already read the database.

| Where | How to run it |
|---|---|
| NixOS | `sudo balance-admin COMMAND`. The module puts it on the system path. It runs as the service user, with the API's settings and credentials. |
| Docker Compose | `docker compose -f deploy/compose.yaml exec api node --import tsx src/admin/cli.ts COMMAND`. The `api` container already holds `DATABASE_URL`, `LIMITS_FILE`, and the object storage settings. Without a TTY, add `-T` after `exec`. |
| A machine with Node and the repository | `pnpm --filter @balance/api admin COMMAND`, with the settings of the API in the environment. |

`--help` prints every command and option. That text is the source of truth for this section.

### Create a group

On NixOS:

```sh
sudo balance-admin groups create --name "Flat 3" --currency GBP --member Ana --member Ben
```

With Docker Compose:

```sh
docker compose -f deploy/compose.yaml exec api node --import tsx src/admin/cli.ts groups create --name "Flat 3" --currency GBP --member Ana --member Ben --base-url https://balance.example.org
```

The tool prints the group ID and the join link:

```text
Created group GROUP_ID.
Join link (shown once; only a hash of the token is stored, so it cannot be shown again):
https://balance.example.org/g#t=TOKEN&g=GROUP_ID
```

| Option | Required | Meaning |
|---|---|---|
| `--name` | Yes | The group name. |
| `--currency` | Yes | The group currency, as an ISO code such as `GBP` or `EUR`. It cannot change later. |
| `--member` | Yes, one or more | One member name. Repeat it for each member. The first one is shown as the creator. |
| `--base-url` | Unless `PUBLIC_BASE_URL` is set | The public address of your site, the one people type in the browser. `http` or `https`, with no path. The option wins over the setting. |
| `--time-zone` | No | An IANA name such as `Europe/London`. The group uses it for its calendar. The default is `UTC`. |

The link is shown once. The server stores only a hash of the token, so no tool can show the link again. Copy it before you close the terminal. If it is lost before anyone opened it, delete the group and create it again.

`groups create` works in both group creation modes. The server caps still apply: at a cap it makes no group and exits with code 6.

Set `PUBLIC_BASE_URL` in `config/api.env` to leave `--base-url` out. On NixOS, `services.balance.baseUrl` sets it for you, and it defaults to `https://` plus your domain, so `--base-url` is not needed there.

### Hand out the join link

| Step | Detail |
|---|---|
| Send it privately | Use a direct message to the members. Anyone with the link can open the group and add themselves. |
| Members open it | On their phone, in the browser. The app asks "Who are you?" and they tap their name. A person who is not listed taps "I am not listed. Add me". |
| Point them to the guide | The [user guide](../docs/guide/README.md) starts with a five step quick start. |
| Guard it | A member can set a group PIN in "Settings and privacy". A new device must then enter it. |
| A leaked link | A member taps "Get a new link" in "Settings and privacy". The old link stops working at once. The tool cannot do this. |

### Only the operator creates groups

| Mode | Who can create a group | Docker Compose, in `config/api.env` | NixOS |
|---|---|---|---|
| `open` (default) | Anyone who reaches the site, on its start page. The operator too, with `groups create`. | `GROUP_CREATION=open` | `services.balance.groupCreation = "open";` |
| `operator` | Only the operator, with `balance-admin groups create`. | `GROUP_CREATION=operator` | `services.balance.groupCreation = "operator";` |

The API reads the mode at start. With Compose, run `docker compose -f deploy/compose.yaml up -d api` after you edit `api.env`. On NixOS, `nixos-rebuild switch` restarts it.

With `operator`:

| Effect | Detail |
|---|---|
| `POST /v1/groups` | Answers `403 group_creation_closed` before it reads the token or spends a budget. Nothing is stored. |
| The app | Reads `GET /v1/instance`. It hides "Create group" and "Restore from a file" and says: "New groups are created by the person who runs this server. Ask them for a link." An app that has not asked yet shows the form, and shows the same sentence when the server answers 403. |
| New accounts | With accounts on, a new passkey account needs the link of a group on the device (D64). Without one the app says to open a group link first. New accounts through your SSO provider do not need it. |
| Existing groups | Joining, syncing, pushing, exports, delete, and link rotation are unchanged. |
| Restore from a file and the JSON import | Both make a new group with `POST /v1/groups`, so both are refused. The Splitwise import works inside an existing group and is not affected. To restore a file, set `GROUP_CREATION=open`, restart the API, let the member restore, then set it back. |
| Your own groups | `balance-admin groups create` works in both modes. |

### List, inspect, and delete groups

On NixOS:

```sh
sudo balance-admin groups list
sudo balance-admin groups list --sort activity --inactive-days 90
sudo balance-admin groups show GROUP_ID
sudo balance-admin groups delete GROUP_ID
sudo balance-admin groups delete GROUP_ID --yes
sudo balance-admin stats
```

With Docker Compose:

```sh
docker compose -f deploy/compose.yaml exec api node --import tsx src/admin/cli.ts --help
docker compose -f deploy/compose.yaml exec api node --import tsx src/admin/cli.ts groups list
docker compose -f deploy/compose.yaml exec api node --import tsx src/admin/cli.ts groups list --sort activity --inactive-days 90
docker compose -f deploy/compose.yaml exec api node --import tsx src/admin/cli.ts groups list --json --limit 50
docker compose -f deploy/compose.yaml exec api node --import tsx src/admin/cli.ts groups show GROUP_ID
docker compose -f deploy/compose.yaml exec api node --import tsx src/admin/cli.ts groups delete GROUP_ID
docker compose -f deploy/compose.yaml exec api node --import tsx src/admin/cli.ts groups delete GROUP_ID --yes
docker compose -f deploy/compose.yaml exec api node --import tsx src/admin/cli.ts stats
```

| Command | Result |
|---|---|
| `groups list` | One row per group: ID, name, created date, time of the newest event, members (active/archived), expenses, events, event bytes, file bytes, PIN set, state. `--sort created\|activity\|size\|events`, `--limit N`, `--inactive-days N`, `--json`. It reads in pages, so many groups need little memory. |
| `groups show ID` | The same fields, member names, currencies, counts by event type, open import batches. It prints no expense text, amount, payment detail, or photo. `--events N` prints the last N events as stored JSON, with a warning that this is member data. `--json` prints JSON. |
| `groups create` | Makes a group and prints its join link once. See [Create a group](#create-a-group). |
| `groups delete ID --yes` | Deletes a group like a member delete: tombstone, 410 for every client, files and rows removed. Without `--yes` it prints what it would delete and exits with code 5. If the object store is down, the group is still marked deleted and the worker finishes the purge. |
| `stats` | Groups by state, events and bytes against the instance caps, files and bytes against the file cap, groups created per month for 12 months. `--json` prints JSON. |
| `demo status`, `demo reset`, `demo remove` | The public demo group. See [Public demo group](#public-demo-group). |

What the tool cannot do:

- It cannot make a join link for an existing group. The server keeps only a hash of the token. Send a new link with `groups create`, or ask a member to rotate the link in the app.
- It never prints token hashes, grant hashes, PIN hashes, or the database URL.
- "State" is `active`, `pending DATE`, or `deleting`. `pending DATE` means the retention warning period, with the planned date. `deleting` means marked deleted, purge not finished. A group whose purge ended has no row. `stats` counts its tombstone.

| Exit code | Meaning |
|---|---|
| 0 | OK |
| 1 | Failed |
| 2 | Usage error or invalid value |
| 3 | Configuration error, also `demo reset` with `DEMO_GROUP` off |
| 4 | Group not found, also `demo remove` with no demo group |
| 5 | `--yes` missing |
| 6 | Refused because the server is at a cap |

**Tested so far.** The tool has tests against an in-memory database. It has not been run in a Compose container. The NixOS smoke checks of Altirix/nix-packages run `groups create` against a real Postgres.

## Status

The Deploy smoke workflow (`.github/workflows/deploy-smoke.yml`) builds the images and starts this stack nightly and in each release, and checks the health of every service, the edge headers and the database role. Until its first run on `main`, the table below is the state. Please run the checklist once and report what fails.

| Part | State |
|---|---|
| Images (`deploy/Dockerfile`) | Not built yet. Every `COPY` path was checked against the file layout. |
| Stack (`deploy/compose.yaml`) | Not started yet. `docker compose config` parses it. No health check or backup has run. |
| Caddy config | Loaded by the Caddy of `deploy/caddy` (built from its `go.mod`) outside a container on 2026-12-19: `caddy validate` passes, and the cache headers, the 3 MB body limit and the CSP answer as written. |
| Database roles | `deploy/postgres/app-role.sql` and the `db-roles` service were run against Postgres 19 with the real migrations on 2026-12-19. The API, the operator tool and the worker ran as the app role. |
| Operator tool | Tested against an in-memory database. Not run in a Compose container. The NixOS smoke checks of Altirix/nix-packages run `groups create` against a real Postgres. |
| Public demo group | Tested against an in-memory database and in the browser suite. Not run against a real Postgres or in a Compose container. |
| Hosted receipt scan | Not called against the live Claude API yet. Its tests use a fake `fetch`. |
| What may break | A pnpm install error, a missing file in an image, a health check, Caddy file rights. Expect to fix small things on the first build. |

## Stack reference

The [quick start](#quick-start) copies the settings and starts the stack. This section holds the rest: how to stop it, local runs, the start order, the ports, and the files.

To stop the stack, run this. The data stays in the volumes:

```bash
docker compose -f deploy/compose.yaml down
```

For a local run with no domain, leave `SITE_ADDRESS=localhost`: Caddy makes a test certificate. To keep the example passwords, set `API_ENV=development` in `api.env` and `migrate.env`, and `WORKER_ENV=development` in `worker.env`. Also run compose with `BALANCE_ENV=development` in the shell. Never do that on a server.

| Order | Service | Waits for |
|---|---|---|
| 1 | `preflight` | Nothing. Fails when an env file has a placeholder password. |
| 2 | `postgres` | `preflight` finished |
| 3 | `migrate` | `postgres` healthy. Runs once, then exits. |
| 4 | `db-roles` | `migrate` finished. Runs once, then exits. See [Database roles](#database-roles). |
| 5 | `api` | `migrate` and `db-roles` finished, `postgres` healthy |
| 5 | `worker` | `migrate` and `db-roles` finished, `postgres` healthy |
| 6 | `web` | `api` healthy |

| Port | Service | Published |
|---|---|---|
| 80, 443 (host) | `web` (Caddy) | Yes, on all addresses. Inside the container Caddy listens on 8080 and 8443. HTTP/1.1 and HTTP/2, no HTTP/3. |
| 8787 | `api` | No. Only Caddy reaches it. |
| 5432 | `postgres` | No |

To open a database shell:

```bash
docker compose -f deploy/compose.yaml exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

### Files

| File | Purpose |
|---|---|
| `deploy/compose.yaml` | Services, networks, volumes, ports. No secrets. Has a check for placeholder passwords. |
| `deploy/Dockerfile` | One file, three image targets: `api`, `worker`, `web`. |
| `deploy/caddy/` | The Caddy of the `web` image: `main.go`, and its version and dependencies in `go.mod` and `go.sum`. |
| `deploy/postgres/app-role.sql` | The database role of the API and the worker. Run by `db-roles`. |
| `.dockerignore` | Keeps tests, docs, and `config/*.env` out of the build context. |
| `config/Caddyfile` | Serves the web app. Sends `/v1` to the API. Sets cache rules. |
| `config/security-headers.caddy` | Strict CSP and other security headers. Imported by the Caddyfile. |
| `config/limits.json` | Rate limits, group quota, and instance caps. Read by the API and the worker at start. |
| `config/postgres.env.example` | Database name, the owner role and the app role, and their passwords. |
| `config/api.env.example` | API settings, including the proxy hop count, group creation, and the hosted scan. |
| `config/migrate.env.example` | The migration job: only `DATABASE_URL`. |
| `config/worker.env.example` | Worker: tick, health file, exchange rates, clean up, retention. |
| `config/web.env.example` | Caddy: the site address (your domain) and the API upstream. |
| `config/sso.env.example` | Optional single sign-on for accounts. Copy it to `config/sso.env` to turn it on. See [SSO sign-in (optional)](#sso-sign-in-optional). |
| `config/*.env` | Your real settings, copied from the examples. Ignored by git. Never commit them. |

## First deploy checklist

Do these steps in order. Stop at the first step that fails, and fix it before you go on. Each step names the result that proves it.

| # | Step | What proves it |
|---|---|---|
| 1 | Copy the env files and set real passwords | No output from the placeholder search |
| 2 | Parse the compose file | No output, exit code 0 |
| 3 | Build the three images | Three `balance-*` images with tag `local` |
| 4 | Check the Caddy config | `Valid configuration` |
| 5 | Bring up the stack | Long running services `healthy`, one-shot services `Exited (0)` |
| 6 | Migrate | `migrations applied` in the log, and the tables exist |
| 7 | Attachment storage | The API logs `object storage ready (filesystem)`, and the folder of the volume `files` belongs to the app user |
| 8 | Health checks through Caddy | `ok`, a JSON `status` of `ok`, and a CSP header |
| 9 | Rate provider fetch | `rates backfilled` in the worker log, and rows in `fx_rates` |
| 10 | Backup and restore drill | The restored scratch database has the same event count |

**Step 1: copy the env files and set real passwords.** Copy and edit them as in the [quick start](#quick-start). Then search for placeholders:

```bash
grep -l 'change-me' config/postgres.env config/api.env config/migrate.env config/worker.env
```

The search must print nothing. The `preflight` service also stops the stack when it finds a placeholder.

**Step 2: parse the compose file.**

```bash
docker compose -f deploy/compose.yaml config -q
```

**Step 3: build the images.** Expect small fixes on the first build (see [Status](#status)).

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

`postgres`, `api`, `worker`, and `web` must read `healthy`. `preflight`, `migrate`, and `db-roles` must read `Exited (0)`. Wait up to two minutes: `worker` has a 120 second start period.

**Step 6: migrate.** The log shows one line from the one-shot `migrate` service. The table list shows `events`, `groups`, `fx_rates`, and the other tables.

```bash
docker compose -f deploy/compose.yaml logs --no-log-pipe migrate
```

```bash
docker compose -f deploy/compose.yaml exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "\dt"'
```

**Step 7: attachment storage.** The API opens the folder at its start. The folder must belong to `node` (uid 1000), the user of the `api` and `worker` images: the images make it with that owner, and a new volume takes it over. The second command must print `node node`.

```bash
docker compose -f deploy/compose.yaml logs --no-log-pipe api | grep 'object storage ready'
```

```bash
docker compose -f deploy/compose.yaml exec api stat -c '%U %G' /var/lib/balance/files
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

**Step 9: rate provider fetch.** The worker fetches at its first tick. It needs outbound HTTPS to the provider host. Wait one tick if the first query shows no rows.

```bash
docker compose -f deploy/compose.yaml logs --no-log-pipe worker
```

```bash
docker compose -f deploy/compose.yaml exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "select count(*), max(date) from fx_rates"'
```

**Step 10: backup and restore drill.** The drill dumps the database, restores it into a scratch database, and compares the event count. It also archives the attachment files volume. Run it on a stack with some data, such as a test group. Keep the files out of the repository. The dump holds every group's data: `umask 077` makes the files readable by you only.

```bash
umask 077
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

Archive the attachment files. With a test group that has a photo, the listing shows a folder for each group ID, with one file for each attachment and a `.type` file beside it:

```bash
docker run --rm -v balance_files:/data:ro -v "$HOME":/backup "$(docker compose -f deploy/compose.yaml config --images | grep -m1 '^postgres:')" tar czf /backup/balance-drill-files.tgz -C /data .
```

```bash
tar tzf "$HOME/balance-drill-files.tgz" | head
```

The volume `balance_caddydata` holds the certificates. Back it up the same way when you want to keep them. A real restore of the files needs a stopped stack and a fresh volume. This drill does not cover it.

## Backups and updates

### Backups

Back up the database and the attachment files together. A database row without its file shows as "not found" in the app. A file without its row is never served.

| What | In the Compose stack | How |
|---|---|---|
| Database | Volume `balance_postgres`, service `postgres` | `pg_dump` in the `postgres` container. Step 10 of the [checklist](#first-deploy-checklist) has the command. Run it with `umask 077`: the dump holds every group's data. |
| Attachment files | Volume `balance_files` | Archive the volume, as in step 10. With an external S3 store, back up its bucket the way that store offers. |
| Certificates | Volume `balance_caddydata` | Optional. Caddy gets new certificates on its own. |
| Settings | `config/*.env`, `config/limits.json` | Keep a private copy. The env files hold passwords. |

Run the backup on a schedule and keep the copies off the server. A deleted group stays in old backups until they expire.

**Restore is not written yet.** The drill of step 10 restores the dump into a scratch database only. A full restore needs a stopped `api` and `worker`. Then load the dump into an empty database, and the files into a fresh volume. Try it on a spare machine before you need it.

On NixOS, the "Backups" section of the module's README shows a backup with `services.postgresqlBackup` and restic.

### Updates

1. Take a database backup. Migrations only go forward.
2. Read the release notes of the new version (`docs/releases/<version>.md`) for steps of your own, such as a new setting.
3. Get the code of the new release tag, not the latest `main`: a release passed every check, including the slow ones, and `main` between releases has not. Use the [release images](#use-the-release-images) of the same tag, or build them.
4. Build and start again. Compose runs `migrate` before the new `api` (see [Migrations](#migrations)).
5. Check `ps` and the logs, as in step 5 of the [quick start](#quick-start).

```bash
VERSION=0.6.1
git fetch --tags
git switch --detach "v$VERSION"
docker compose -f deploy/compose.yaml build
docker compose -f deploy/compose.yaml up -d
```

The base images are pinned by digest. [Update the pinned images](#update-the-pinned-images) says how to move them. A new Postgres major version needs more than a new image: see [Postgres major upgrades](#postgres-major-upgrades). On NixOS, follow "Upgrades and rollbacks" in the module's README.

### Postgres major upgrades

A Postgres major version (17, 18, 19) cannot read the data folder of another major version. A new minor version (19.0 to 19.1) can, and needs only the new image. So when Dependabot or you move the `postgres` image to a new major version, the data must be copied across. Never merge such a change and run `up -d` on its own: the new server would start on an empty cluster, and the app would look empty.

The volume `balance_postgres` is mounted at `/var/lib/postgresql`. Postgres 18 and later keep each major version in its own folder there (`19/docker`, later `20/docker`), so the old cluster stays next to the new one until you remove it.

`deploy/postgres-upgrade/upgrade.sh` does the copy with `pg_dump` and `pg_restore`. It works for any pair of versions, because the dump is plain SQL objects and data, not the data folder. The steps:

1. Stops the stack, so nothing writes during the copy.
2. Starts the old image on the old cluster, without a network, and counts the rows of every table (`table-counts.sql`).
3. Dumps the database to `$BACKUP_DIR` (default `$HOME`), readable by you only.
4. Starts the new `postgres` service, and stops if its cluster already holds tables.
5. Restores the dump in one transaction, so a failure leaves an empty database, never half of one. Then it updates the planner statistics.
6. Counts the rows again, and stops with the stack down if any count differs.
7. Starts the stack. `migrate` runs as usual and finds the migrations already applied.

It never changes or deletes the old cluster.

**The upgrade, step by step.** On the server, in the repository:

```bash
# 1. Take a normal backup first (Backups, above).
# 2. Note the old image, digest included, before you pull:
docker compose -f deploy/compose.yaml config --images | grep '^postgres:'
# 3. Get the change that moves the image.
git pull
# 4. Copy the data. Arguments: old image, old volume, old mount point.
deploy/postgres-upgrade/upgrade.sh 'postgres:19-alpine@sha256:<old digest>' balance_postgres /var/lib/postgresql
```

Before the first upgrade to 19, add this line to `config/postgres.env`, if it is not there yet:

```
POSTGRES_INITDB_ARGS=--locale-provider=builtin --locale=C.UTF-8
```

The new cluster is created once, at step 4, with these settings. The builtin locale sorts text the same way on every image and OS, so a later image change cannot break the text indexes. The old image used the libc locale, which can change under you. After the cluster exists, the line has no effect.

The move from 17 to 19 also moved the volume, because Postgres 17 kept its data in `balance_pgdata` at `/var/lib/postgresql/data`:

```bash
deploy/postgres-upgrade/upgrade.sh 'postgres:17-alpine@sha256:f9cf3e1f0066f0eb0c48707d864f0ac5941e9ff454a072077d97a4d278d07d73' balance_pgdata /var/lib/postgresql/data
```

**Check, then clean up.** Open the app and check a group or two. When you are sure, remove the old cluster:

```bash
# After 17 to 19: the old volume.
docker volume rm balance_pgdata
# After a later upgrade, for example 19 to 20: the old folder in the volume.
docker compose -f deploy/compose.yaml exec postgres rm -rf /var/lib/postgresql/19
```

Delete the dump file once you no longer need it. It holds every group's data.

**Way back.** If the new version misbehaves, set the old `image:` lines back in `deploy/compose.yaml` and start again. For 17, also set the volume line back to `pgdata:/var/lib/postgresql/data` and add `pgdata:` under `volumes:`. The old cluster was never touched. Data written after the upgrade is not in it.

The script was tried on 17 to 19 with the real migrations and 1,000 events: the row counts, constraints, triggers, and the drizzle migration journal came across. Read each new major version's release notes before the upgrade anyway, for changes in behaviour that a dump does not show.

## Passwords

The example files hold placeholder passwords that start with `change-me`. Replace every one of them, also the password inside `DATABASE_URL`. A good way to make one:

```sh
openssl rand -base64 24
```

Two checks stop a start with a placeholder:

- The API and the worker refuse to start when `DATABASE_URL`, or `OBJECT_STORAGE_SECRET_KEY` of an external S3 store, still holds one. `migrate` reads only `DATABASE_URL`, and checks that one. The error names the setting, never the value.
- Compose runs a small `preflight` service first. If `postgres.env` still holds a placeholder (`POSTGRES_PASSWORD`, `APP_DB_PASSWORD`), it fails and Postgres does not start.

For local work only, the development settings of the [stack reference](#stack-reference) accept the placeholders. Never use them on a server.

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

## Same origin only

The web app and the API must share one origin. The Caddyfile does this: it serves the app and sends `/v1` to the API. The CSP allows `connect-src 'self'`, and the API has no CORS setting. A setup with the API on another domain is not supported. The API refuses to start if `CORS_ALLOWED_ORIGINS` is set.

## On-device reader files

The app reads receipts on the phone (D33). The build puts the reader files in `/ocr/` of the web root, in one folder per version: `/ocr/ppocrv4-en-1-ort1.31.1/` for PaddleOCR (about 21 MB). They are not in the service worker precache. A phone downloads them at its first scan.

| Fact | Detail |
|---|---|
| Caddy | `handle /ocr/*` serves them with `Cache-Control: public, max-age=31536000, immutable`. Caddy sends `.mjs` as JavaScript and `.wasm` as `application/wasm`. Nothing to set. |
| Transfer | The `encode` rule packs the 14.8 MB WebAssembly to about 3.8 MB. The first PaddleOCR download is about 10 MB on the wire. |
| Headers | `config/security-headers.caddy` sends `Cross-Origin-Embedder-Policy: require-corp` beside `Cross-Origin-Opener-Policy: same-origin`, so the page is cross-origin isolated and the reader runs on up to 4 threads. The CSP already allows `'wasm-unsafe-eval'` and same origin workers. Another server must send both headers too, or the reader falls back to one thread (about 3 times slower). |
| Another server | Serve the same folder with the same types and cache header. A wrong `.wasm` or `.mjs` type stops PaddleOCR. The app then says that it could not read the receipt on this device, and offers to enter the items by hand, or the server reader when it is on. There is no second reader. |
| Old devices | A browser with no WebAssembly SIMD cannot run the reader. It downloads nothing, and the scan screen says so at once. |

### PDF reader files

The app reads receipt PDFs on the phone with pdf.js (Apache-2.0, see `apps/web/ocr-models/NOTICE.md`). The PDF never goes to the server.

| Fact | Detail |
|---|---|
| Code | Two hashed files in `/assets/`: `pdfjs-<hash>.js` (about 445 kB, 134 kB gzip) and the worker `pdf.worker-<hash>.js` (about 1.2 MB). The app loads them only when someone picks a PDF. |
| Data | `/pdfjs/6.5.438/` holds about 3 MB in about 200 files: `standard_fonts/` (`.pfb`, `.ttf`), `cmaps/` (`.bcmap`), `wasm/` (`.wasm`, `.js`), `iccs/` (`.icc`) and the `LICENSE`. A PDF fetches only the files it needs, often none. |
| Caddy | `handle /pdfjs/*` serves the folder with `Cache-Control: public, max-age=31536000, immutable`. A missing file is a 404. `/assets/*` already has the same rule. |
| Service worker | None of these files is in the precache. The service worker keeps each one in the cache `balance-pdfjs-6.5.438` after its first use, so a PDF opens offline once the reader has run. |
| Headers | No new header. The CSP already allows same origin scripts, workers, fetches and `'wasm-unsafe-eval'`. |
| Another server | Serve `/pdfjs/` as static files with the same cache header. Send `.js` as JavaScript and `.wasm` as `application/wasm`. Never answer a missing file there with `index.html`. |

## Receipt scan with the Claude API (optional, hosted)

The app reads receipts on the phone by default (see [On-device reader files](#on-device-reader-files)). The server reader is optional (decision D20). The Claude API of Anthropic is described here. An [OpenAI-compatible endpoint](#receipt-scan-with-an-openai-compatible-endpoint-optional) is the other. Both are off by default. It reads up to 12 photos of one long receipt in one scan. A provider of another kind is a code change: [Adding a receipt reader](../docs/guide/developer-guide.md#8-adding-a-receipt-reader).

**The receipt photos leave your server.** They go to Anthropic over HTTPS for each scan that a person starts with "Read on the server". A receipt can show personal data, such as a shop address, a date and time, and the last digits of a card. Tell the people of your groups before you turn it on. The on-device reader stays the default of the app (D33).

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
| Status | **Not called against the live service yet.** The adapter ran only against a fake `fetch`. Run the live check below once before you rely on it. |
| Network | The `api` container needs outbound HTTPS to `api.anthropic.com` (port 443). It has it through the `edge` network. If your host or firewall blocks outbound traffic, allow that one host. |
| Off by default | No `SCAN_PROVIDER` means the scan is off. The scan routes answer `404` and `GET /v1/scan/status` says `{"enabled":false}`. The app hides the server choice. A scan key with no `SCAN_PROVIDER` stops the start. |
| No GPU | It needs no GPU and no other service. |
| The key | `ANTHROPIC_API_KEY` in `config/api.env`. The API reads it at start and sends it in one header to `api.anthropic.com` and nowhere else. It is never logged, never in an error, and never sent to an app. Never commit `config/api.env`. |
| Fixed address | The provider address is fixed in the code. Only `API_ENV=development` may change it, for tests. Redirects are refused. |
| Where jobs live | In the memory of the API process during the job only. Never in the database, object storage, or a log. A restart loses the jobs that run, and the app shows a failed scan. |
| **One API process** | A job exists only in the process that took it. With two API processes, a poll can reach the other one and get `404`. Run one API process, or make the proxy send one client to one process (sticky routing by client IP or by the `Authorization` header). The scan has no shared queue. The shipped compose stack runs one `api` service. Do not scale it with `--scale api=2` while the scan is on. |
| Cost | Each photo is billed by Anthropic. The photo budgets below cap the photos for each IP key and each group. The group quota and the active job caps still apply. |
| Retries | A `429`, `5xx`, or `529` (overloaded) answer gets one more try after a short wait (at most 10 s). Any other error gets none. |

### Turn it on

Add these lines to `config/api.env` (the template has them, commented):

```bash
SCAN_PROVIDER=anthropic
ANTHROPIC_API_KEY=your-key
```

Restart the stack:

```bash
docker compose -f deploy/compose.yaml up -d
```

The log shows `receipt scan is on (anthropic, model claude-haiku-5-5)`. The status route answers `"provider":"anthropic"` and `"max_photos":12`:

```bash
curl -s https://your.domain.example/v1/scan/status
```

To turn it off, remove `SCAN_PROVIDER` and the other scan keys from `config/api.env` and restart `api`.

### Settings of the hosted provider

| Where | Key | Default | Meaning |
|---|---|---|---|
| `config/api.env` | `SCAN_PROVIDER` | none | `anthropic`. Unset: the scan is off. Any other value stops the start, with the list of providers. |
| `config/api.env` | `ANTHROPIC_API_KEY` | none | Required. At most 512 printable characters, no spaces. |
| `config/api.env` | `SCAN_ANTHROPIC_MODEL` | `claude-haiku-5-5` | The model. |
| `config/api.env` | `SCAN_ANTHROPIC_MAX_TOKENS` | `16000` | Most output tokens of one answer, 1024 to 32000. A cut answer fails as `response_too_large`. |
| `config/api.env` | `SCAN_ANTHROPIC_TIMEOUT_SECONDS` | `60` | Most seconds of one request, each try. At most `SCAN_TIMEOUT_SECONDS`. |
| `config/api.env` | `SCAN_ANTHROPIC_BASE_URL` | none | Tests only. Needs `API_ENV=development`. |
| `config/api.env` | `SCAN_TIMEOUT_SECONDS` | `90` | Most seconds for one scan, both tries and the wait. Then the job is `failed` with `timeout`. |
| `config/api.env` | `SCAN_CONCURRENCY`, `SCAN_QUEUE_LENGTH` | `1`, `8` | Scans that run at once, and scans that may wait. A new scan over the queue gets `503 scan_busy`. |
| `config/api.env` | `SCAN_RESPONSE_FORMAT` | `json_schema` | `none` never asks the model for structured output. |
| `config/limits.json` `scan` | `perGroupPerDay` | `20` | Scans for each group in a day. Over it: `429 scan_quota_exceeded`. In memory, resets on restart. |
| `config/limits.json` `scan` | `perIp` | `20` in `3600` s | Scan requests for each client IP: `429 rate_limited`. |
| `config/limits.json` `scan` | `maxActiveJobsPerIp`, `maxActiveJobsPerGroup` | `1`, `2` | Jobs that wait or run for each client IP key (IPv4 address, or IPv6 /56) and for each group: `429 rate_limited`. |
| `config/limits.json` `scan` | `maxImageBytes`, `maxImageSide`, `maxImagePixels` | 2 MiB, 4096, 8,000,000 | Limits of each photo. Do not set `maxImageBytes` above 3,000,000. |
| `config/limits.json` `scan` | `maxInFlight`, `maxInFlightPerIp`, `bodyDeadlineSeconds` | `4`, `1`, `20` | Image bodies read at once, and the body deadline. |
| `config/limits.json` `scan` | `jobTtlSeconds`, `maxRetainedJobs` | `600`, `200` | A job is deleted this long after it was made, if no one read it. |
| `config/limits.json` `scan` | `maxPhotos`, `maxTotalImageBytes` | `12`, 12,000,000 | Photos in one scan and their bytes together. `maxTotalImageBytes` is at most 20,000,000. |
| `config/limits.json` `scan` | `apiImagesPerIp`, `apiImagesPerGroup` | `60`, `120` in `3600` s | Photos sent to the provider for each IP key and each group. Each must be at least `maxPhotos`, or the API refuses to start. |
| `config/limits.json` `scan` | `maxImageSide` | `4096` | Must be at most 8000 for this provider. |

The API refuses to start if a scan key is set with no `SCAN_PROVIDER`. Restart `api` after you edit either file. A `limits.json` from before 2026-12-07 may still hold `gpuSecondsPerIp`: remove it, or the API refuses to start (the key went with the local runtime). Caddy lets a scan upload be up to 21 MB (the largest `maxTotalImageBytes` plus the form). Every other `/v1` body keeps the 3 MB limit.

### How the app sends several photos

One photo is the raw image body. Several photos are one `multipart/form-data` body with one part named `photo` for each photo, top of the receipt first, each with its own `Content-Type` (`image/jpeg`, `image/png`, or `image/webp`). The API checks each photo as it checks one. More photos than the provider takes get `422 scan_too_many_photos`. `GET /v1/scan/status` gives `provider`, `max_photos`, and `max_total_image_bytes`.

### Reasons that a scan fails

The app polls the job and shows a fixed text for the reason. No text of the model or the provider reaches the app.

| Reason | Meaning | What to check |
|---|---|---|
| `runtime_unavailable` | The API could not reach the provider, or it was busy. The scan is not counted for the group. | The detail word below. |
| `runtime_error` | The provider answered with an error. | The detail word below. |
| `timeout` | The scan ran past `SCAN_TIMEOUT_SECONDS`. | Raise the timeout. |
| `bad_output` | The answer was not the expected JSON. | Usually a photo that is not a receipt. |
| `response_too_large` | The answer was over 256 KiB, or cut at the token cap. | Scan fewer photos. |
| `internal` | The API failed on its own. | The API log. |

The API log has one line for each failed job with the reason, and sometimes a fixed detail word: `scan job failed: timeout` or `scan job failed: runtime_error (auth)`. It never holds an image, an answer, a provider message, or a key.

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

To compare models on a folder of receipt images that each have a `name.expected.json` next to them (the format is in `tests/fixtures/receipts/images`), run `pnpm --filter @balance/eval eval -- --dir <folder> --models claude-haiku-5-5,claude-sonnet-5-5` with `ANTHROPIC_API_KEY` set. Each image is billed.

To score the provider on your own receipt photos, put them in the git-ignored folder `tests/eval/local-receipts/costco-uk` (the default), in top-to-bottom name order. Then run the script below. It sends all photos as one scan and compares the draft with `packages/core/test/receipt/fixtures/uk-warehouse.truth.json`, with the same metrics as the on-device reader. With no key or no folder it prints a note and stops. It never copies the photos, but running it sends them to Anthropic:

```bash
ANTHROPIC_API_KEY=your-key pnpm --filter @balance/eval claude-receipts
```

Use `--dir` and `--truth` for another folder and truth file. Each photo must be at most 5 MB.

## Receipt scan with an OpenAI-compatible endpoint (optional)

`SCAN_PROVIDER=openai-compatible` sends the photos to any endpoint that speaks the OpenAI Chat Completions API with image input: a gateway such as Bifrost or LiteLLM, a router such as OpenRouter, a local server such as Ollama or vLLM, or OpenAI itself. Everything above about jobs, limits, budgets, the one API process, and retries holds for it too.

**Measure each endpoint and model before members use it.** Not every endpoint, or every model behind one, takes images or `response_format` with a JSON schema. A model that ignores the schema can still answer in the right shape, and the API checks every answer, but a weak model gives poor drafts that look done. Run the eval of `tests/eval` with your settings (`SCAN_PROVIDER=openai-compatible ... pnpm --filter @balance/eval eval -- --dir <photos> --models a,b`) and keep the numbers.

**Say where the photos go.** `SCAN_OPENAI_SENT_TO` is shown to members before they send, as in "sent on to OpenRouter". Name who reads the photos in the end: behind a gateway, that is the provider the gateway routes the model to, not the gateway.

| Where | Key | Default | Meaning |
|---|---|---|---|
| `config/api.env` | `SCAN_OPENAI_BASE_URL` | none | Required. The base of the API, the part before `/chat/completions`, such as `https://openrouter.ai/api/v1` or `http://gateway.example.com:4000/v1`. `http` is allowed for an endpoint on your own network. No user, password, query, or fragment. Redirects are refused. |
| `config/api.env` | `SCAN_OPENAI_MODEL` | none | Required. The model name as the endpoint knows it. |
| `config/api.env` | `SCAN_OPENAI_SENT_TO` | none | Required. Where the photos go, in members' words, at most 60 characters. |
| `config/api.env` | `SCAN_OPENAI_API_KEY` | none | Sent as `Authorization: Bearer`. Leave it unset for an endpoint that takes no key. At most 512 printable characters, no spaces. |
| `config/api.env` | `SCAN_OPENAI_MAX_TOKENS` | `16000` | Most output tokens of one answer, 1024 to 32000. |
| `config/api.env` | `SCAN_OPENAI_TIMEOUT_SECONDS` | `60` | Most seconds of one request, each try. At most `SCAN_TIMEOUT_SECONDS`. |

The shared keys (`SCAN_TIMEOUT_SECONDS`, `SCAN_CONCURRENCY`, `SCAN_QUEUE_LENGTH`, `SCAN_RESPONSE_FORMAT`) and the `scan` limits are those of the table above. `scan.maxImageSide` has no cap of its own here: set it to what your model takes. Set `SCAN_RESPONSE_FORMAT=none` for an endpoint that refuses `response_format`.

## Images

| Service | Image | What it holds | Runs as |
|---|---|---|---|
| `api` and `migrate` | `balance-api` (target `api`) | Node 22 and the TypeScript source. Started with `node --import tsx`. | user `node`, read-only root, `/tmp` in memory, volume `files` at `/var/lib/balance/files` (`api` only) |
| `worker` | `balance-worker` (target `worker`) | Same, plus the API source (it imports `@balance/api/store`). | user `node`, read-only root, `/tmp` in memory, volume `files` at `/var/lib/balance/files` |
| `web` | `balance-web` (target `web`) | Caddy, the built app in `/srv/web`, `config/Caddyfile`. | user `balance` (10001), read-only root, volumes for `/data` and `/config` |

| Topic | Detail |
|---|---|
| No JavaScript build | The API and worker have no build step. The images run TypeScript through `tsx`, which is a dependency of both, so the install is `--prod`: dev tools stay out. The images are larger than a compiled build would be. |
| pnpm | The build runs `corepack enable`. Corepack takes the pnpm version from `packageManager` in the root `package.json`. The install uses `--frozen-lockfile`. |
| Node | `node:22-alpine`, pinned by digest. Same major version as `.nvmrc`. |
| Source is part of the image | A code change needs `docker compose build`. |
| Limits file | `config/limits.json` is mounted read-only at `/etc/balance/limits.json`. Compose sets `LIMITS_FILE` to it. Restart `api` and `worker` after you edit it. |
| Hardening | `cap_drop: ALL`, `no-new-privileges` (api, worker, migrate, db-roles, preflight, web), read-only root, `init: true`. `web` has no capability at all: Caddy listens on 8080 and 8443 inside the container, and compose maps host ports 80 and 443 to them. `postgres` has a read-only root too (socket folder and `/tmp` in memory), `no-new-privileges`, and only the five capabilities its entry point needs to set up the data folder and drop to the `postgres` user (`CHOWN`, `DAC_OVERRIDE`, `FOWNER`, `SETGID`, `SETUID`). The only writable places of `api` and `worker` are `/tmp` (in memory) and the attachment volume `files`. |
| Networks | `backend` (everything but Caddy) is internal: it has no route out, so Postgres and the one-shot jobs cannot reach the internet. `edge` (Caddy and the API) is the way out for ACME and the optional scan and SSO providers. `egress` (the worker only) is the way out for the rate provider, notifications, and an outside S3 store. |
| Migration job | `migrate` reads `config/migrate.env` (only `DATABASE_URL`, as the owner role), not `api.env`. It gets no object storage secret and no other API setting. It refuses a placeholder password. |
| Database role | `api` and `worker` connect as the app role of [Database roles](#database-roles): rows only, no superuser. |
| Logs | Each long running service keeps at most three log files of 10 MB (`logging` in `deploy/compose.yaml`). |
| Caddy admin | The admin API is off (`admin off`). The health check asks `http://127.0.0.1:8080/healthz`. |
| Request size | Caddy refuses a `/v1` body over 3 MB (the largest API body is a 2 MiB photo). The scan upload route allows 21 MB. |

## Migrations

| Question | Answer |
|---|---|
| Who runs them? | The one-shot `migrate` service: `node --import tsx src/db/migrate.ts` in the API image. |
| When? | Before `api` and `worker` start. Both wait for `migrate` to finish without error. |
| Two API replicas? | They start after `migrate`. Each still runs the same migration at start, and finds nothing to apply. |
| Several at once? | Safe. Each run takes a database lock. One process migrates; the others wait, then find nothing to do. |
| A failed migration | All pending migrations run in one transaction. A failure leaves the database as it was. The log names the error. |
| After an upgrade | `docker compose build`, then `up -d`. Compose runs `migrate` again before the new `api`. |
| Going back | Migrations only go forward. To go back, restore the backup taken before the upgrade. |

To see what an update would apply, without a change, run this. Exit code 3 means some migrations are pending:

```bash
docker compose -f deploy/compose.yaml run --rm migrate node --import tsx src/db/migrate.ts --status
```

The API, the worker, and `migrate` refuse to start in two cases. Both leave the database as it was:

| Log message | Cause | Fix |
|---|---|---|
| `It was migrated by a newer release` | The code is older than the database. Old code could damage newer data. | Run the newer release again, or restore the backup taken before the upgrade. |
| `A migration file was changed after it was applied` | A migration file differs from the released one. | Check out a released version. Never edit `apps/api/drizzle`. |

### Postgres locale

Postgres sorts text by a locale. The default of the official image is the C library locale `en_US.utf8`. An OS or image update can change that sort order. Text indexes then return wrong results until you rebuild them. The builtin `C.UTF-8` locale of Postgres 17 and later never changes.

| Case | What to do |
|---|---|
| A new server | Keep `POSTGRES_INITDB_ARGS` from `config/postgres.env.example` in `config/postgres.env`. |
| An existing database | Postgres reads the setting only when it makes a new data folder. Add it before the next major upgrade, which makes a new one. |
| The log warns `sorts text with the OS C library` | The database uses a C library locale. After an image change, run `REINDEX DATABASE` once, then move to the builtin locale at the next major upgrade. |

## Database roles

The API faces the internet, so it connects to Postgres as a role that can read and write rows and nothing else. Only the one-shot `migrate` job connects as the owner of the schema.

| Role | Setting | Used by | Rights |
|---|---|---|---|
| Owner | `POSTGRES_USER`, `POSTGRES_PASSWORD` in `postgres.env` | `migrate`, `db-roles`, and you, for a database shell or a backup | The superuser that the Postgres image makes. Owns every table, runs the migrations. |
| App | `APP_DB_USER`, `APP_DB_PASSWORD` in `postgres.env` | `api`, `worker`, the operator tool | Reads and writes the rows of the app tables. Rows of `events` are added and removed by a group delete, never changed. Cannot change or drop a table, run a program on the server, read its files, or turn off a trigger. |

The one-shot `db-roles` service makes the app role after `migrate`, with `deploy/postgres/app-role.sql`. Each run sets the password of `postgres.env` and grants the same rights on every table, so a release that adds a table needs nothing from you. To change the app password, edit `postgres.env`, `api.env` and `worker.env`, then run `docker compose -f deploy/compose.yaml up -d db-roles api worker`.

The API and the worker look for pending migrations at their start. With none they only read, so the app role has no right to create anything. A pending migration fails for this role: only `migrate` changes the schema.

**Move a running server to the app role.** A server set up before this section has one role, and `api.env` and `worker.env` connect as the owner. Nothing changes until you take these steps: with no `APP_DB_USER`, `db-roles` does nothing and exits.

1. Take a database backup ([Backups](#backups)).
2. Add the two lines to `config/postgres.env`. Make the password with `openssl rand -base64 24`, and keep it free of `@`, `:` and `/`, or percent-encode it in the URLs:

   ```
   APP_DB_USER=balance_app
   APP_DB_PASSWORD=<new password>
   ```

3. Make the role. `migrate` runs first and finds nothing to apply:

   ```bash
   docker compose -f deploy/compose.yaml up -d db-roles
   docker compose -f deploy/compose.yaml logs --no-log-pipe db-roles
   ```

   The log ends with `database role balance_app ready`.
4. In `config/api.env` and `config/worker.env`, change `DATABASE_URL` to the app role. `config/migrate.env` keeps the owner:

   ```
   DATABASE_URL=postgres://balance_app:<new password>@postgres:5432/balance
   ```

5. Start the API and the worker with the new setting, and check them as in step 5 of the [checklist](#first-deploy-checklist):

   ```bash
   docker compose -f deploy/compose.yaml up -d api worker
   docker compose -f deploy/compose.yaml ps -a
   ```

6. Check who is connected. The answer lists `balance_app` only: the API and the worker.

   ```bash
   docker compose -f deploy/compose.yaml exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "select usename, count(*) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() group by usename"'
   ```

**Way back.** Set `DATABASE_URL` of `api.env` and `worker.env` back to the owner and run `docker compose -f deploy/compose.yaml up -d api worker`. The app role can stay; to remove it, take the two lines out of `postgres.env` and run `docker compose -f deploy/compose.yaml exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "drop owned by balance_app; drop role balance_app"'`.

This section is for the Compose stack. The NixOS module of Altirix/nix-packages does not read `postgres.env`. With a local database it runs `deploy/postgres/app-role.sql` itself.

## Update the pinned images

Images are pinned by digest. This is the state:

| Image | Where | Pin | Digest |
|---|---|---|---|
| `node:22-alpine` | `deploy/Dockerfile` (`NODE_IMAGE`) | tag and digest | `sha256:4e5e4d77...` read on 2026-12-05 |
| `caddy:2-alpine` | `deploy/Dockerfile` (`CADDY_IMAGE`) | tag and digest | `sha256:003a9780...` read on 2026-12-05 |
| `golang:1.27-alpine` | `deploy/Dockerfile` (`GO_IMAGE`), builds the Caddy of `deploy/caddy/go.mod` | tag and digest | `sha256:5f450166...` read on 2026-12-16 |
| Caddy and its Go modules | `deploy/caddy/go.mod` and `go.sum` | module version and checksum | Caddy `v2.11.9`, read on 2026-12-19 |
| `postgres:19-alpine` | `deploy/compose.yaml` (`preflight`, `postgres`, `db-roles`), `.github/workflows/database.yml` | tag and digest | `sha256:cac45fb4...` read on 2026-12-13 |
| `postgres:17-alpine` | `.github/workflows/database.yml` (the old server of the upgrade test) | tag and digest | `sha256:f9cf3e1f...`, the digest of the 17 to 19 upgrade command below |
| GitHub Actions | `.github/workflows/*.yml`, `.github/actions/*` | full commit SHA, version in a comment | Dependabot keeps them current. |

Notes:

- The web image runs a Caddy built from source, not the binary of `caddy:2-alpine`: the release image scan refuses that binary when Caddy's Go or dependencies lag behind security fixes. Its version is the `github.com/caddyserver/caddy/v2` line of `deploy/caddy/go.mod`, which Dependabot updates. A moved `caddy:2-alpine` digest changes the base image only, not the Caddy binary. To move Caddy by hand: `go get github.com/caddyserver/caddy/v2@<version> && go mod tidy` in `deploy/caddy`. `golang.org/x/net` and `github.com/klauspost/compress` are raised above Caddy's own requirement for the image scan: once Caddy requires the same or newer, `go mod tidy` drops the raise on its own.
- The images of `.github/workflows/database.yml` are the digests of this table, so the migration and upgrade tests run on the server images you run. Dependabot does not update an image in a workflow: move them with the compose ones.
- The digests are the multi-architecture index digests. They were read from a public mirror of Docker Hub, not from your registry.
- The tags `22-alpine`, `2-alpine`, `19-alpine` move to new minor versions. The digest does not. Docker uses the digest.
- Dependabot is set up (`.github/dependabot.yml`): each week it proposes updates for GitHub Actions, npm, Docker, and the compose images. It keeps a digest or a SHA current once one is there.
- To pin an action, read the commit of its tag, for example `gh api repos/actions/checkout/git/ref/tags/v7`, and write `uses: actions/checkout@<full commit SHA> # v7`. If the tag is an annotated tag, read the commit behind it.

To read a digest and pin it:

```bash
docker buildx imagetools inspect node:22-alpine
```

Copy the line `Digest:` into the `image:` or `ARG` line after `@`.

## Recurring bill worker

The `worker` service posts recurring bills (D18). It runs from the `balance-worker` image (build it first). It applies the database migrations at start, like the API, after the `migrate` service did.

| Setting in `config/worker.env` | Default | Meaning |
|---|---|---|
| `WORKER_TICK_SECONDS` | `900` | Pause from the end of one tick to the start of the next. |
| `WORKER_BATCH_SIZE` | `100` | Due bills read by one query. A tick reads pages until none is left. |
| `WORKER_HEALTH_FILE` | none (the example sets `/tmp/balance-worker-alive`) | File written after each tick. The compose health check reads its age. |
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

### Notifications

Members can turn on notifications for a device: new expenses, payments, and reminders to pay. The worker sends them to the push service of the browser.

| Setting in `config/api.env` and `config/worker.env` | Default | Meaning |
|---|---|---|
| `PUSH_ENABLED` | `true` | `false`: the app does not offer notifications and the worker sends none. Use the same value in both files. |

The server makes its own key pair at the first start and keeps it in the database, so there is nothing to set up. A restored backup keeps the same keys.

The worker needs outbound HTTPS to these hosts. It never contacts another host for a notification.

| Browser | Hosts |
|---|---|
| Chrome, Edge on Android, and others built on Chromium | `fcm.googleapis.com`, `jmt17.google.com` |
| Firefox | `*.push.services.mozilla.com` |
| Safari | `*.push.apple.com` |
| Edge on Windows | `*.notify.windows.com` |

Messages are encrypted for the device, so the push service cannot read them.

### Bills in a foreign currency

When a recurring bill is in another currency than the group base currency, the worker reads the stored rates and locks the rate of each run date (D11, D12) before it posts the run. The expense gets that rate with source `provider`: the total converts once, then the payer and share lines split the result.

The rule: a run posts only with a final rate (D13). A rate is final when the table has a published day on or after the run date that holds both currencies. The rate used is the one of the run date, or the latest earlier published day within 7 days (weekend, holiday). So a run on a Saturday posts on Monday after the ECB publication, with Friday's rate, and a run today posts after today's publication. Until then the run is not posted, the bill keeps its `next_due`, and the next tick asks again. Later runs of the same bill wait too, so runs post in date order. Waiting is not a failure: the tick log says `recurring run waits for a rate: RATE_PENDING` (or `RATE_TABLE_INVALID` for a stored value that is not a usable rate), and the tick summary counts the bills that wait. With `RATES_ENABLED=false` and no rates in the table, foreign currency bills do not post at all. Base currency bills never wait.

A failed fetch is logged as a code and tried again at the next tick. It never delays the recurring bills. More than one worker can run: rates are stored with idempotent upserts. The read budget for `/v1/rates` is `rate.ratesPerIp` in `config/limits.json`.

## Attachment storage

Attachment files (receipt photos, at most 2 MiB each) live in object storage. The API talks to it through a small port with three adapters. You choose one with `OBJECT_STORAGE_DRIVER` in `config/api.env`.

| Driver | Use it for | Settings |
|---|---|---|
| `filesystem` | The compose stack (the example files set it), or any single box. Files go in a folder. Back up this folder with the database. | `OBJECT_STORAGE_PATH` |
| `s3` (the default when the setting is unset) | An external S3 compatible store. | `OBJECT_STORAGE_ENDPOINT`, `OBJECT_STORAGE_BUCKET`, `OBJECT_STORAGE_REGION`, `OBJECT_STORAGE_ACCESS_KEY`, `OBJECT_STORAGE_SECRET_KEY` |
| `memory` | Development only. Every file is lost at restart. The API refuses it unless `API_ENV=development`. | none |

In the compose stack the named volume `files` (on the host `balance_files`) is mounted at `/var/lib/balance/files` in `api` and `worker`, the `OBJECT_STORAGE_PATH` of both example files. The images make that folder owned by `node` (uid 1000), the user they run as, and a new volume takes over that owner. The root of both containers stays read-only. Each attachment is the file `<groupId>/<attachmentId>`, with its content type in `<groupId>/<attachmentId>.type` beside it.

For `s3`: set `OBJECT_STORAGE_DRIVER=s3`, remove `OBJECT_STORAGE_PATH`, and set the lines that `config/api.env.example` and `config/worker.env.example` hold as comments, in both files. Make a user on the store that may use only this bucket, never the admin login of the store. The `api` service reaches the store through the `edge` network and the `worker` through `egress`. You can then remove the `files` lines from `deploy/compose.yaml`. The API makes the bucket at start when it is missing. The secret is read from the environment, signed into requests with SigV4, and never logged or put in an error. The API has no library for this: the signing code is in `apps/api/src/storage/sigv4.ts` and a test checks it against the published AWS examples.

Rules the API applies on every upload: type WebP or JPEG by magic bytes, at most 2 MiB counted while the body streams, SHA-256 equal to the client's, no EXIF, XMP, or ICC data, at most 1600 px on a side, group and instance quota.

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

## Moving from the old MinIO service

Up to 0.5 the compose stack kept attachment files in a MinIO service (`minio`, `minio-init`, volume `balance_miniodata`). Its image, `quay.io/minio/minio`, can no longer be pulled without a login and gets no updates, so the stack now uses the `filesystem` driver on the volume `balance_files`. If you never started the old stack, there is nothing to move. Skip this section.

A plain copy of the old volume does not work. MinIO keeps each object as a folder `<bucket>/<key>/` with an `xl.meta` file, and keeps small objects inside that file. The `filesystem` driver needs one plain file for each attachment, `<groupId>/<attachmentId>`, and its content type in `<groupId>/<attachmentId>.type`. So the files go out through the old MinIO with `mc mirror`, and a second step writes the `.type` files.

You need the old MinIO image, which Docker keeps from your earlier runs. Check that it is there before you change anything. Keep `config/minio.env` from your old checkout: the steps read its root login and `MINIO_BUCKET`.

```bash
docker image ls quay.io/minio/minio
```

If the list is empty, stop here and keep the volume `balance_miniodata`: only a MinIO server can read it, so you need a MinIO build of your own (from source) for step 4.

**1. Stop the old stack.** The volumes stay.

```bash
docker compose -f deploy/compose.yaml down
```

**2. Update the code and the settings.** Get the new version (`git pull`). In `config/api.env` and `config/worker.env`, set the two lines below and remove the lines `OBJECT_STORAGE_ENDPOINT`, `OBJECT_STORAGE_BUCKET`, `OBJECT_STORAGE_REGION`, `OBJECT_STORAGE_ACCESS_KEY` and `OBJECT_STORAGE_SECRET_KEY`.

```bash
OBJECT_STORAGE_DRIVER=filesystem
OBJECT_STORAGE_PATH=/var/lib/balance/files
```

**3. Build the images and make the new volume.** `create` makes the containers and the volume `balance_files` and starts nothing.

```bash
docker compose -f deploy/compose.yaml build
docker compose -f deploy/compose.yaml create
```

**4. Copy the objects out of the old MinIO into the new volume.** This starts the old image once, with no network, on both volumes. Use the tag of your old `deploy/compose.yaml`.

```bash
docker run -d --name balance-minio-move --network none --env-file config/minio.env \
  -v balance_miniodata:/data -v balance_files:/files \
  quay.io/minio/minio:RELEASE.2025-09-07T16-13-09Z server /data
```

```bash
docker exec balance-minio-move sh -c 'until mc alias set old http://127.0.0.1:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" > /dev/null 2>&1; do sleep 2; done; mc mirror "old/$MINIO_BUCKET" /files'
```

Compare the counts. The first is the number of objects in the bucket, the second the number of files copied. They must be equal:

```bash
docker exec balance-minio-move sh -c 'mc ls --recursive "old/$MINIO_BUCKET" | wc -l; find /files -type f | wc -l'
```

```bash
docker rm -f balance-minio-move
```

**5. Write the `.type` files and give the folder to the app user.** The type comes from the first bytes of each file: the API accepted only WebP, JPEG and PDF, and checked those bytes at upload. `node` is uid 1000 in the `api` and `worker` images. This uses the `postgres` image of the stack, which you already have.

```bash
docker run --rm --network none -v balance_files:/files "$(docker compose -f deploy/compose.yaml config --images | grep -m1 '^postgres:')" sh -c '
  cd /files
  find . -type f ! -name "*.type" | while read -r f; do
    case "$(head -c 4 "$f" | od -An -tx1 | tr -d " \n")" in
      ffd8ff*) type=image/jpeg ;;
      52494646) type=image/webp ;;
      25504446) type=application/pdf ;;
      *) echo "unknown type, not moved: $f" >&2; continue ;;
    esac
    printf %s "$type" > "$f.type"
  done
  chown -R 1000:1000 /files
  chmod 700 /files'
```

**6. Start the stack and open a group with a photo in the app.** `--remove-orphans` removes the old `minio` and `minio-init` containers if they are still there.

```bash
docker compose -f deploy/compose.yaml up -d --remove-orphans
```

**7. Clean up, once the photos open.** Keep a backup of the old volume until you are sure. Then remove it, the old settings file, and the old image:

```bash
docker volume rm balance_miniodata
rm config/minio.env
docker image rm quay.io/minio/minio:RELEASE.2025-09-07T16-13-09Z
```

**Way back.** The old volume is never changed by these steps. Check out the old version, put the `OBJECT_STORAGE_*` lines of the old `api.env` and `worker.env` back, and start it. Photos added after the move are only in `balance_files`.

To keep an S3 store instead (MinIO you run elsewhere, or another service), skip the steps above and set the `s3` lines of [Attachment storage](#attachment-storage).

## Live updates (Server-Sent Events)

Each open app holds one stream: `GET /v1/groups/{id}/stream` (D08). It sends only the new head seq of the group. The device then pulls the events.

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
| `demo` section | The public demo group, when `DEMO_GROUP=on` (see "Public demo group" below). | Only visitors of the demo group. |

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

## Group delete and retention

A member deletes a group in Settings (D27). The worker deletes a group with no member activity for a long time (O3). Both remove every row and every object under `<groupId>/`, in a fixed order that survives a crash.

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

## Accounts and passkeys (optional)

A person can make an account to lock their member (D52). It has no email and no password: it signs in with passkeys. Accounts are off by default. With them off, the account routes answer 404 and the app shows no account screen.

| Setting | Where | Default | Meaning |
|---|---|---|---|
| `PASSKEY_ORIGIN` | `config/api.env` | unset (off) | The address people open Balance on, for example `https://balance.example.org`. It must use `https`, except `http://localhost` for tests. No path. Read at start. |
| `accountPerIp` | `config/limits.json` | 30 in 15 minutes | Account requests with no session yet, for each client IP: passkey options, create, sign in, recovery, pairing, and a new device code. |
| `devicePollPerIp` | `config/limits.json` | 240 in 10 minutes | Checks of a new device that waits for approval, for each client IP. It asks every 3 seconds for at most 5 minutes. |

Choose the address with care. A passkey works only on the address it was made on. If you move Balance to a new address, every person must sign in again with their recovery code.

| Topic | Detail |
|---|---|
| What is stored | Passkey public keys, labels, and dates. The SHA-256 of each session, pairing code, device code and its secret, claim code, and recovery code. No secret in clear. |
| Worker | The worker finishes due resets. It clears the payment details of the member and unlinks it. Run the worker when accounts are on. |
| Group delete | The purge removes the links, admins, claims, resets, and log of the group. Accounts stay. |
| A person lost every passkey and the recovery code | Another linked member starts a reset in the app. With too few linked members, it ends after 7 days by itself. |

## SSO sign-in (optional)

With accounts on, people can also sign in with your own OpenID Connect provider (D57), and so with the passkey they already keep there. People with no login at the provider keep using Balance's own passkeys. An operator can allow provider users only.

The settings live in their own file. Compose reads `config/sso.env` when it exists, so the file being there is the switch. It needs Docker Compose 2.24 or newer.

```bash
cp config/sso.env.example config/sso.env
docker compose -f deploy/compose.yaml up -d api
```

| Setting | Default | Meaning |
|---|---|---|
| `SSO_ISSUER` | unset (off) | The issuer URL. `https`, no query. Balance reads `<issuer>/.well-known/openid-configuration`. |
| `SSO_CLIENT_ID` | none | The client ID at the provider. |
| `SSO_CLIENT_SECRET` or `SSO_CLIENT_SECRET_FILE` | none | The client secret, or a file that holds it. Set one, or neither for a public client. |
| `SSO_NAME` | `SSO` | The name on the button, "Continue with Kanidm". |
| `SSO_ONLY` | `false` | `true`: new accounts only through the provider. Passkey sign-in, recovery codes and device codes are closed. An older account with no link keeps its locked members, but can only link the provider. Your account then signs in and out through the provider: see below. |
| `SSO_ALLOWED_GROUPS` | unset | A comma list. The ID token `groups` claim must hold one of them. |
| `SSO_SESSION_DAYS` | `30` | Days a session made through the provider lasts. Then the device signs in at the provider again. |

Register this redirect URI at the provider, with your `PASSKEY_ORIGIN` in front:

```
https://balance.example.org/v1/accounts/sso/callback
```

### Kanidm

Kanidm gives each client its own issuer, wants PKCE S256, and signs ID tokens with ES256. Balance handles all three. Limit who may sign in with a scope map on a group, and leave `SSO_ALLOWED_GROUPS` unset. Run these with the Kanidm CLI, signed in as an admin:

```bash
kanidm group create balance_users
kanidm group add-members balance_users <your-login>
kanidm system oauth2 create balance "Balance" https://balance.example.org
kanidm system oauth2 add-redirect-url balance https://balance.example.org/v1/accounts/sso/callback
kanidm system oauth2 update-scope-map balance balance_users openid
kanidm system oauth2 show-basic-secret balance
```

Then in `config/sso.env`:

```
SSO_ISSUER=https://idm.example.org/oauth2/openid/balance
SSO_CLIENT_ID=balance
SSO_CLIENT_SECRET=<the secret from show-basic-secret>
SSO_NAME=Kanidm
```

| Topic | Detail |
|---|---|
| What is stored | The SHA-256 of the issuer and the provider's user ID, and the link and last use dates. No email and no name. A sign-in in progress keeps its state, nonce and PKCE verifier for 10 minutes. |
| Move to the provider only | A signed-in person links the provider, then picks "Use Kanidm only". That removes the account's app passkeys and its recovery code. Recovery is then done at the provider. |
| Turning on `SSO_ONLY` | At the next start, every account with no link gets a link-only session: it can open the account screen, link the provider, sign out, or delete the account. Its members stay locked. |
| Signing in with `SSO_ONLY` | Opening Your account goes to the provider without a press, once per tab until a sign-in works. After a problem it waits at the button. This never makes an account: a person with none comes back to the choice between a new one and linking an older one. |
| Signing out with `SSO_ONLY` | Balance has no sign-out of its own. The provider does not tell Balance when its session ends, so a device stays signed in for up to `SSO_SESSION_DAYS`. Set fewer days to shorten that. Older sessions with no end get this one at the next start. |
| Provider down | The button answers "Kanidm can't be reached right now". App passkeys still work unless `SSO_ONLY=true`. |

## Public demo group

The server can offer one public demo group, so a visitor can try the app before making a group. It is off by default. With it off there is no demo route, no entry on the start page, and no demo rows in the database.

| Setting | Where | Default | Meaning |
|---|---|---|---|
| `DEMO_GROUP` | `config/api.env` and `config/worker.env` | `off` | `on`: the start page shows "Try the demo". Set the same value in both files. Read at start. |
| `resetHours` in the `demo` section | `config/limits.json` | `6` | Hours between two resets, 1 to 168. |
| `maxEventsPerGroup` in the `demo` section | `config/limits.json` | `5000` | Event quota of the demo group, used when it is lower than the group quota. |
| `maxGroupStorageBytes` in the `demo` section | `config/limits.json` | `5242880` (5 MiB) | Counted event bytes of the demo group, used when lower than the group quota. |

How it works:

| Topic | Detail |
|---|---|
| Opening it | "Try the demo" asks `GET /v1/demo` for the link of the current demo group and opens it through the normal join flow. The visitor picks a sample member on "Who are you?". |
| First demo group | Made by the first visitor after you turn the demo on, or by the worker at its next tick, whichever is first. |
| Sample data | Four made-up people (Zephyr, Marigold, Quill, Bramble) on a weekend in Lisbon, in euros: equal splits, a split by items with a service charge, an expense in pounds, a payment, and a category of its own. Built from `apps/api/src/demo/seed-data.ts` through the same checks as a push. |
| Notice | Every screen of the demo group says that it is public, that anyone can see and change it, and when the next reset is due. |
| Reset | The worker replaces the demo group at its first tick after the planned time, so a reset can come up to one `WORKER_TICK_SECONDS` late. Each reset makes a new group with a new ID and link, points the start page at it, and deletes the old one through the group delete path. |
| After a reset | A phone that still holds the old group gets `410` at its next sync, and says "The demo was reset". The start page opens the new one. Changes in the old group are gone, also unsent ones. |
| Races | The API, the worker, and the operator tool take one Postgres advisory lock for every change of the demo group, so two resets at once make one new group. |
| Group creation | The demo group works with `GROUP_CREATION=operator` and when the server is at its group cap. It does not count against `maxInstanceGroups`, and retention never warns about it or deletes it. |
| The link | The token of the demo group is stored in clear in the table `demo_group`, so the start page can hand it out. It opens only the demo group. Every other group keeps only a hash of its token. |

What the demo group refuses, in the app and on the server (`403 demo_refused`, or a refused event in a push):

| Refused | Why |
|---|---|
| Photo uploads and kept receipt pictures | Strangers must not store files on your server. |
| The server receipt reader | It may call a paid provider. The demo group never calls the Claude API, whatever `SCAN_PROVIDER` is. Reading on the device still works. |
| Set or remove a PIN, get a new link | One visitor would lock out all the others. |
| Delete for everyone | Only a reset replaces the demo group. |
| Imports | Large batches, and the demo is not a place for real data. |
| Payment details | A stranger could put a real account behind a made-up member. |

What a busy or abused demo can and cannot do:

| Topic | Detail |
|---|---|
| Other groups | The demo group has its own smaller quota. When it is full, its pushes get `413 quota_exceeded` until the next reset. Other groups are not affected. |
| Budgets | The push and pull budgets of one group apply to the demo group too. Many visitors share them, so a busy demo can answer `429` for a while. The live update caps of the server are shared with every group. |
| Content | Anyone can type any text into the demo group, also the group name. A reset removes it. To remove it sooner, reset by hand. |
| Recurring bills | A visitor can add one. The worker posts it like any bill, inside the demo quota, until the reset. |

Commands:

On NixOS (the module does not set `DEMO_GROUP` yet, so there the demo needs the setting added to the environment of the API, the worker, and the tool):

```sh
sudo balance-admin demo status
sudo balance-admin demo reset
sudo balance-admin demo remove --yes
```

With Docker Compose:

```sh
docker compose -f deploy/compose.yaml exec api node --import tsx src/admin/cli.ts demo status
docker compose -f deploy/compose.yaml exec api node --import tsx src/admin/cli.ts demo reset
docker compose -f deploy/compose.yaml exec api node --import tsx src/admin/cli.ts demo remove --yes
```

| Command | Result |
|---|---|
| `demo status` | The switch in this environment, the reset interval, the current demo group, when it was made, and when the next reset is due. `overdue` means the worker has not reset it: check that `DEMO_GROUP=on` is in `config/worker.env`. `--json` prints JSON. |
| `demo reset` | Replaces the demo group now. Needs `DEMO_GROUP=on` in the environment of the tool, else it exits with code 3. |
| `demo remove` | Deletes the demo group and its link. Use it after you turn the demo off. Without `--yes` it prints what it would delete and exits with code 5. With no demo group it exits with code 4. |

To turn the demo off: set `DEMO_GROUP=off` in both files, restart the API and the worker, then run `demo remove --yes`. Until then the old demo group stays open to the phones that hold its link.

## Errors that a client can see on a full server

| Status and code | Meaning |
|---|---|
| `413 batch_too_large` | This request is too big. Send fewer events at once. |
| `413 quota_exceeded` | This group has reached its own limit (events, or attachment files). |
| `403 group_creation_closed` | This server lets only its operator create groups (`GROUP_CREATION=operator`). |
| `403 demo_refused` | The public demo group does not offer this action (see "Public demo group"). |
| `413 instance_full` | The whole server is full. Try later or tell the operator. |
| `429 rate_limited` | Too many requests. Wait for `Retry-After` seconds. |
| `503 storage_unavailable` | The object store did not answer. The upload can be sent again. |
| `503 scan_busy` | The scan queue is full. Wait for `Retry-After` seconds. |
| `429 scan_quota_exceeded` | This group used its scans for the day. Wait for `Retry-After` seconds. |
| `410 group_deleted` | The group was deleted. The app removes it from the device. |
