# Balance deployment

| File | Purpose |
|---|---|
| `deploy/compose.yaml` | Services, volumes, ports. No secrets. Has a check for placeholder passwords. |
| `config/postgres.env.example` | Template for database settings. |
| `config/Caddyfile` | Serves the web app. Sends `/v1` to the API. Sets cache rules. |
| `config/security-headers.caddy` | Strict CSP and other security headers. Imported by the Caddyfile. |
| `config/limits.json` | Rate limits, group quota, and instance caps. Read by the API at start. |
| `config/api.env.example` | Template for API settings, including the proxy hop count. |
| `config/minio.env.example` | Template for object storage settings. |
| `config/worker.env.example` | Template for the recurring bill worker: tick interval, batch size, health file. |
| `config/postgres.env` | Real database settings. Not committed. |
| `config/minio.env` | Real object storage settings. Not committed. |
| `config/worker.env` | Real worker settings. Not committed. |

## Start

Copy each template to its real name, then edit the passwords. Run these commands from the repository root:

```sh
cp config/postgres.env.example config/postgres.env
cp config/minio.env.example config/minio.env
cp config/worker.env.example config/worker.env
pnpm install
docker compose -f deploy/compose.yaml up -d
docker compose -f deploy/compose.yaml down
```

Ports bind to 127.0.0.1 only.

## Passwords

The example files hold placeholder passwords that start with `change-me`. Replace every one of them, also the password inside `DATABASE_URL`. A good way to make one:

```sh
openssl rand -base64 24
```

Two checks stop a start with a placeholder:

- The API refuses to start when `DATABASE_URL` (or `POSTGRES_PASSWORD`, `MINIO_ROOT_PASSWORD`) still holds one. The error names the setting, never the value.
- Compose runs a small `preflight` service first. If an env file still holds a placeholder, it fails and Postgres and MinIO do not start.

For local work only, set `API_ENV=development` for the API and `BALANCE_ENV=development` for compose. Never do that on a server.

## Recurring bill worker

The `worker` service posts recurring bills (D18). It runs the TypeScript source of this checkout, so run `pnpm install` before the first start. It applies the database migrations at start, like the API.

| Setting in `config/worker.env` | Default | Meaning |
|---|---|---|
| `WORKER_TICK_SECONDS` | `900` | Pause from the end of one tick to the start of the next. |
| `WORKER_BATCH_SIZE` | `100` | Due bills read by one query. A tick reads pages until none is left. |
| `WORKER_HEALTH_FILE` | none | File written after each tick. The compose health check reads its age. |
| `LIMITS_FILE` | `config/limits.json` | The group quota applies to recurring posts like to a push. |
| `WORKER_ENV` | `production` | `development` accepts the placeholder password. |

One tick posts at most 400 missed runs of each bill. The rest post on the next tick. More than one worker can run: a bill is posted by one worker at a time, and a run is never posted twice. The worker stops after the bill it is on when it gets `SIGTERM`. Logs hold codes and counts only, never titles, names, or amounts.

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

- The API must be reachable only through the proxy. Do not publish the API port. If a client can reach the API directly, it can write any address in the header and dodge the per-IP limits.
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
| `maxInstanceStorageBytes` | Total stored bytes. Approximate (read every 30 seconds). | New groups and pushes that add events get `413 instance_full`. Reads keep working. |
| `pinAttemptPerIp`, `pinAttemptPerGroup` | Wrong group PIN entries. A right PIN gives its token back. | Holders of the link who try PINs. A device that holds a PIN grant never needs it to sync. |
| `pinCheckPerIp`, `pinCheckPerGroup` | Slow PIN hash work. Every unlock, PIN set, change, or removal uses one token, right PIN or wrong. Nothing gives it back. | Devices that enter a PIN. Sync of a device that holds a grant never uses it. A link rotation refills the group budget. |
| `pinHashSlots` | Memory and CPU: PIN hashes that run at once (`running`, 32 MiB each) and PIN requests that may wait (`queued`). | Over both, a PIN request gets `429` at once, before any hash runs. |
| `maxPinGrantsPerGroup` | Rows of PIN grants in one group. | At the cap, a new unlock drops the oldest grant. That device enters the PIN again. |
| `maxTrackedKeys` | Memory of every budget. | Most budgets forget the least recently used key. The four PIN budgets never forget a key in use: when full, a new key gets `429` until one refills. |

Set `maxInstanceStorageBytes` below the size of your disk. Counted bytes are an estimate of disk use, not an exact count.

### Request timeouts

| Setting in `config/api.env` | Default | Meaning |
|---|---|---|
| `API_REQUEST_TIMEOUT_SECONDS` | `30` | Most time for a whole request, body included. A slow body cannot hold a request open. |
| `API_HEADERS_TIMEOUT_SECONDS` | `30` | Most time to receive the request headers. Not above the request timeout. |

A push is also checked again under the group row lock, so a request whose body arrives after a link rotation or a PIN change stores nothing.

## Same origin only

The web app and the API must share one origin. The Caddyfile does this: it serves the app and sends `/v1` to the API. The CSP allows `connect-src 'self'`, and the API has no CORS setting. A setup with the API on another domain is not supported. The API refuses to start if `CORS_ALLOWED_ORIGINS` is set.

## Errors that a client can see on a full server

| Status and code | Meaning |
|---|---|
| `413 batch_too_large` | This request is too big. Send fewer events at once. |
| `413 quota_exceeded` | This group has reached its own limit. |
| `413 instance_full` | The whole server is full. Try later or tell the operator. |
| `429 rate_limited` | Too many requests. Wait for `Retry-After` seconds. |
