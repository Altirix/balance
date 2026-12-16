# M1 security review: link, token, sync API, CSP

Date: 2026-12-04. Code reviewed: the M1 code at commit `aa939dc`, with the sync engine and the offline end-to-end test included.
Method: code reading plus proof scripts. The scripts run the real modules (Hono app, PGlite with the real migrations, `@balance/core`, `@balance/schema`, web helpers) with `tsx`. The scripts are not kept in the repository. The review changed no repository file.

## Result in one line

The M1 exit criterion "Security review has no open high finding" is **met** after the fixes below. The review found 3 High findings. All three were denial of service. None exposed group data or tokens.

### State of the findings

| ID | Severity | State | Fix |
|---|---|---|---|
| F1 | High | Closed | The `Rate` schema checks length first and uses a linear pattern. |
| F2 | High | Closed | The fold is linear. 100,000 events fold in 0.64 s (before: about 1 hour). The server cache has count and byte caps. |
| F3 | High | Closed | A valid token is never refused for failed attempts from the same IP. Proxy hops are explicit (`TRUSTED_PROXY_HOPS`). |
| F4 | Medium | Closed | Time zones are checked. The client falls back to UTC. |
| F5 | Medium | Closed | Instance caps for groups and storage (`config/limits.json`). |
| F6, F7, F8, F10, F13, F15 to F19 | Low, Info | Closed | Schema and API hardening.  |
| F9 | Low | Partly fixed | `.github/dependabot.yml` watches `github-actions`, `npm`, `docker`, and `docker-compose` each week. The Node and Postgres images are pinned by digest. Still open: the CI actions are pinned by tag, because their commit SHAs were not available, and the MinIO image has a tag only. Test: `tools/ci/test/deploy-config.test.ts`: "watches github-actions, npm, and docker". |
| F11 | Low | Closed | The Settings screen has "Leave group on this device". It wipes the local copy of the group. |
| F12 | Info | Closed | `packages/schema/test/privacy-fields.test.ts` (no email, phone, or address field name in any exported schema). `tools/ci/test/privacy-guards.test.ts` (deny-list of analytics, ads, tracking, and error reporting packages in `tools/ci/privacy-guards.config.json`; no third-party http or https text in the web source and the shipped config; CSP sources). `tools/docs` release wording lint. The runtime audit still opens only `/` by default (`defaultPaths`). |
| F14 | Info | Accepted | Reason is in the finding. |

The findings below show the state at review time.

## 1. Findings table

| ID | Severity | Area | File:line | Confirmed | Impact |
|---|---|---|---|---|---|
| F1 | High | Sync API, schema | packages/schema/src/primitives.ts:44-63 | Yes | One request with no link blocks the API event loop for minutes (ReDoS in `Rate`). |
| F2 | High | Projection, sync API, web | packages/core/src/projection/records.ts:71-91 | Yes | Fold cost grows with the square of the entity count. Anyone can create a group and stall the API and every member's browser. |
| F3 | High | Rate limiting | apps/api/src/security/rate-limit.ts:196-203, config/api.env.example (TRUST_PROXY=false) | Yes | 20 bad requests per 15 minutes from a stranger lock every user out (429 on valid tokens). Instance-wide with the shipped default. |
| F4 | Medium | Sync API, web | packages/schema/src/events/group.ts:13-16, packages/core/src/projection/apply/group.ts:211-214, apps/web/src/group/events.ts:7-16 | Yes | A holder sets an unknown time zone. Main screens of every member crash. No in-app fix. |
| F5 | Medium | Quota | config/limits.json, apps/api/src/security/quota.ts:59-68 | Yes (by config arithmetic) | No instance-wide storage cap. A stranger can fill the disk at about 1 GB per IP per hour. |
| F6 | Low | Sync API, web outbox | apps/api/src/db/event-store.ts:336-358, apps/web/src/sync/push.ts:93-106 | Yes (server side) | Valid-by-schema input (lone surrogate, year 0000) gives 500. The client outbox then blocks on that event forever. |
| F7 | Low | Authorship | packages/schema/src/envelope.ts:76-91, apps/web/src/screens/activity/ActivityEntryCard.tsx:18, apps/web/src/sync/notices.ts:82 | Yes | A member event can claim `device_id: "system"` or another device's ID. The log then shows "system" or "this device". |
| F8 | Low | Hostile content | packages/schema/src/primitives.ts:72-89 | Yes | Bidi override and zero-width characters are allowed in names and titles. Lines can look like other text or other members. |
| F9 | Low | CI, deploy | .github/workflows/ci.yml:21-27, deploy/compose.yaml:7,22 | Yes | Actions pinned by tag, images by floating tag. A moved tag runs new code. |
| F10 | Low | Deploy | config/*.env.example | Yes | Example passwords `change-me`. Nothing refuses them at start. |
| F11 | Low | Shared device | 02 Architecture section 11.4 vs apps/web/src | Yes | "Leave group on this device" is a listed control but does not exist. The token stays in IndexedDB. |
| F12 | Low | Privacy guards | tools/ci/request-audit.config.json, packages/schema/test | Yes | Promised guards are missing: no "email" schema test, no ad/analytics dependency lint, runtime audit loads only `/`. |
| F13 | Info | Existence oracle | apps/api/src/routes/groups.ts:96-102 | Yes | `POST /groups` answers 409 when a group ID exists or a token is in use. |
| F14 | Info | Existence oracle | apps/api/src/db/event-store.ts:152-165, 246-248 | Yes | `id_reuse` tells a holder that an event ID exists in some other group. |
| F15 | Info | Error bodies | apps/api/src/http/request.ts:9-14 | Yes | Zod issues echo request key names (for example `Unrecognized key: "<script>"`). JSON with nosniff, so no XSS. |
| F16 | Info | Rate limiting | apps/api/src/security/rate-limit.ts:198-202, 181-188 | No (by reading) | Check-then-take race lets a burst pass the auth budget. Push and pull take the group token before the IP check. |
| F17 | Info | Logging | apps/api/src/db/migrate.ts:37-40 | No (by reading) | The migrate CLI logs `err.message`. `main.ts` logs only `err.name`. |
| F18 | Info | Quota | apps/api/src/security/quota.ts:12, 40-42 | No | Fixed 256-byte row overhead likely undercounts real row and index size. |
| F19 | Info | CSP vs config | config/security-headers.caddy:4, apps/web/src/config.ts:17 | Yes (by reading) | `connect-src 'self'` blocks the supported split-origin option (`VITE_API_BASE_URL` plus CORS). |

Counts: Critical 0, High 3, Medium 2, Low 7, Info 7.

## 2. Findings in detail

### F1 (High): ReDoS in the `Rate` schema, reachable without a link

Evidence. `Rate` has `.max(32)` and a regex. In Zod 4 a failed check does not stop later refinements. The second refinement calls `significantDigits`, which runs `fracPart.replace(/0+$/, '')` (primitives.ts:47). On a fraction like `0000...0001` this regex backtracks in quadratic time.

`POST /v1/groups` parses `CreateGroupRequest`, which is an array of `ClientEvent`. Any event type is parsed before the superRefine checks types. So an `expense.created` event with a long rate is parsed on the create route. The only gate is a well-formed random bearer token and the `groupCreate` budget (10 per hour per IP).

Reproduction (`redos.mts`, `redos-create.mts`):

| Input | Time |
|---|---|
| `Rate.safeParse('1.' + '0'.repeat(50000) + '1')` | 0.9 s |
| same with 200 000 zeros | 13.8 s |
| `POST /v1/groups`, random token, 300 KB body with that rate | 400 after **31.4 s** of blocked event loop |
| 1 MB body (extrapolated, quadratic) | about 6 minutes |

The API is one Node process, so every other request waits.

Fix.
- Make `significantDigits` linear: strip trailing zeros with a loop, not `/0+$/`.
- Stop parsing a too-long string early: `z.string().max(32, { abort: true })` (or check length inside the refine first).
- Review every `.refine` for cost on inputs that already failed a length check.
- Add a test: `Rate.safeParse('1.' + '0'.repeat(500000) + '1')` finishes in under 50 ms.
- Defence in depth: `CreateGroupRequest` could parse only `group.created` and `member.added` bodies instead of the full `ClientEvent` union.

### F2 (High): Quadratic projection fold, on the server and in every browser

Evidence. `putRecord` copies `state.history` (one key per entity) and the whole record map on every event (records.ts:78-90). `stageBatchEvent` copies the staged list the same way (apply/batch.ts:566-567). So one event costs O(number of entities), and a fold of N events costs O(N squared).

Where the fold runs:
- API: `createFoldingStateLoader().load` folds the whole log on a cache miss (state-loader.ts:83). A miss happens after a restart, after LRU eviction (256 groups), and for every first push to a group. Each push also applies its events on the cached state (event-store.ts:296).
- Web: `loadState` runs `project(events)` from scratch on every live query (apps/web/src/group/local.ts:82). The join flow folds the whole log (join.ts:216). This runs on the main thread.

Anyone can create a group, so a stranger can build a large log. Settlements are small: one costs about 640 stored bytes, so 100 000 events (the quota) fit in the 100 MB storage quota.

Reproduction (`fold-quadratic.ts`, `api-fold-dos.mts`):

| Entities in log | Pure core fold |
|---|---|
| 1 000 | 0.28 s |
| 4 000 | 3.5 s |
| 8 000 | 16.3 s |
| 16 000 | 84.5 s |

End to end through the API with default quota: one push of 200 settlements takes 0.29 s at 1 000 entities and 0.89 s at 6 000. A single-event push with a cold cache at 6 000 entities blocks for **9.8 s**. At the 100 000 event quota the extrapolated cold fold is about an hour. The upload needs only 30 pushes per 6 000 events, well inside `pushPerGroup` (120 per minute).

Memory: the cache keeps up to 256 full states with full history. Large groups can push the process out of memory. Not measured.

The same log also freezes every member's browser. A hostile member can break all other members' clients this way.

Fix.
- Make `putRecord` O(1) amortised: mutate private maps inside one fold and freeze or copy once at the end, or use a persistent map structure. Keep history per entity as an append-only array referenced by ID, not a re-spread object.
- Keep a hard cap on events per group that matches what the fold can handle in, for example, 200 ms, until snapshots (O9) exist.
- Run the server fold off the main thread or with a time budget. Evict by size, not by count.
- Add a performance test: fold of 20 000 events in under 1 s.

### F3 (High): Failed-auth budget blocks valid tokens; shared key behind the proxy

Evidence. The `authFailure` middleware runs before auth on every route except health (app.ts:69-71). When an IP has 20 recorded 401s, it answers 429 for **all** requests from that key, including requests with a valid token (rate-limit.ts:196-203). The shipped `config/api.env.example` sets `TRUST_PROXY=false`, while the Caddyfile puts the API behind Caddy (`api:8787`). Then every request has the socket address of Caddy, so all users share one key.

Reproduction (`lockout.mts`, default limits, all requests from one socket address as behind Caddy):

| Step | Result |
|---|---|
| Member creates a group and pulls | 201, 200 |
| Stranger sends 20 requests with random tokens | 401 each |
| Member pulls with the valid token | **429**, `Retry-After: 45` |
| Any group create in the same hour | 429 |

One bad request every 45 seconds keeps the lockout. With `TRUST_PROXY=false` the per-IP push, pull, and create budgets are also global (create: 10 groups per hour for the whole instance).

With `TRUST_PROXY=true` the problem is smaller but remains: one stranger behind the same carrier NAT, office NAT, or IPv6 /64 locks out members on that network.

Fix.
- Only refuse requests that fail auth. Let a request with a valid token pass even when the IP failure budget is empty (check the budget after the token lookup fails, or before the lookup only for requests that carry no valid-format token).
- Ship `TRUST_PROXY=true` in the example for the documented Caddy topology, and refuse to start with `TRUST_PROXY=false` when the first request carries `X-Forwarded-For` from a private address (or log a one-time warning).
- Add a test: valid token still works after 20 failures from the same IP.

### F4 (Medium): Unknown time zone through `group.updated` breaks every member's app

Evidence. `TimeZone` checks shape only. `isKnownTimeZone` is checked only in `CreateGroupRequest` (groups.ts:316). The core does not check `group.updated` (apply/group.ts:211-214). The web client calls `Intl.DateTimeFormat` with the group time zone in `dateInZone` on the expense list, expense form, expense detail, activity build, settle up, and join (`addMeToGroup`). There is no React error boundary, so a throw during render blanks the app. M1 has no UI that writes `group.updated`, and rollback UI is M2, so members cannot fix it in the app.

Reproduction. `api-probes.mts` P1: push `group.updated` with `time_zone: "Foo/Bar"` gives 200 inserted. `tz-client.mts`: the schema accepts `Foo/Bar`, and the web `dateInZone('Foo/Bar')` throws `RangeError: Invalid time zone specified`.

Fix.
- Check `isKnownTimeZone` for `group.updated` in core (so server and clients agree) and reject with `INVARIANT_VIOLATION`.
- In the web client, fall back to UTC when `Intl` rejects a zone, and add an error boundary.
- Note: Node and browsers can know different zone lists. Prefer a fixed allow list shipped in `@balance/schema`.

### F5 (Medium): No instance-wide storage cap

Evidence. Quota is per group (100 MB). Group creation is limited only per IP (10 per hour). There is no global cap and no inactive-group purge yet (O3). One IP can create 10 groups per hour and fill each to 100 MB (pushPerIp allows 240 MB per minute), so about 1 GB per hour per IP, and much more with IPv6 or many IPs. This also feeds F2.

Fix. Add a global storage and group-count ceiling with a clear refusal, a lower quota for new groups that grows with age or activity, alerting on disk use, and the O3 inactive purge.

### F6 (Low): 500 on input that the schema accepts; outbox blocks on it

Evidence. `api-probes.mts` P4: a label with a lone surrogate (`"bad\ud800"`) passes Zod, and the Postgres insert fails, so 500. P7b: `client_ts: "0000-01-01T00:00:00.000Z"` passes `z.iso.datetime()`, and Postgres rejects year 0, so 500. The web push loop treats 500 as a server problem and retries the same head event forever (push.ts:93-106), so all later events from that device stay unsent. I did not confirm that the UI can produce a lone surrogate (for example by a paste cut at `maxLength`).

Fix. Reject lone surrogates in `label` and `Note` (check `String.prototype.isWellFormed`). Bound `Timestamp` to a sane year range (for example 2000 to 2100). Map database data errors to 400 or 422 so the client can reject the one event.

### F7 (Low): Device ID is self-reported, including `"system"`

Evidence. The schema requires `device_id: "system"` for system authors, but it does not forbid `"system"` for member authors (envelope.ts:76-91). The create route forbids it (groups.ts:328), the push route does not. `system-device.mts`: a member event with `device_id: "system"` gives 200. The activity card labels that device as the system (ActivityEntryCard.tsx:18). Any other device ID can also be copied from the log, and the client then marks the event as "this device" (notices.ts:82). 02 Architecture section 11.4 lists "Activity log shows device IDs" as a control against a leaked link, and 06 Privacy section 5 tells members to check the log for unknown changes. Both controls rely on a value that any holder can forge.

Fix. Reject `device_id === "system"` for `author_kind: "member"` in `checkEnvelope`. State in 06 Privacy that member and device shown in the log are claims by the sender, not proof.

### F8 (Low): Bidi and invisible characters in display text

Evidence. `label` blocks only C0 controls and DEL. `api-probes.mts` P8: member name `"Ana‮gnp.exe​"` is stored. React escapes it, so there is no XSS, but U+202E and similar characters reorder the rest of a line, and zero-width characters let two members look the same.

Fix. Reject or strip bidi controls (U+202A to U+202E, U+2066 to U+2069), zero-width characters (U+200B to U+200D, U+FEFF), and other format characters (Unicode category Cf) in `label`. Optionally NFC-normalise. Wrap user text in `<bdi>` in the UI.

### F9 (Low): Unpinned actions and images

Evidence. `actions/checkout@v4`, `pnpm/action-setup@v4`, `actions/setup-node@v4` use tags. `postgres:17-alpine` and `minio/minio` (latest) use floating tags. Good points: `permissions: contents: read`, `pull_request` (not `pull_request_target`), no secrets, `--frozen-lockfile`, and pnpm 10 blocks dependency install scripts by default (no `onlyBuiltDependencies` list).

Fix. Pin actions and images by digest. Add Dependabot or Renovate to update the pins.

### F10 (Low): Default credentials in example env files

Evidence. `POSTGRES_PASSWORD=change-me`, `MINIO_ROOT_PASSWORD=change-me-min-8-chars`, and the same password in `DATABASE_URL`. Ports bind to 127.0.0.1, so exposure needs local access or a later compose change.

Fix. Refuse to start (API and a compose pre-check) when a password still starts with `change-me`. Suggest `openssl rand` in the README.

### F11 (Low): No way to remove a group from a shared device

Evidence. The token lives in IndexedDB `groups.token` until site data is cleared. 02 Architecture section 11.4 lists "Leave group on this device clears IndexedDB data" as the control for a lost device. No such action exists in `apps/web/src` (no screen, no i18n string). Link rotation did not exist at review time.

Fix. Add "Leave group on this device", or mark the control as not built in 02 and 06.

### F12 (Low): Promised privacy guards are missing

Evidence. 06 Privacy section 1 promises: a schema test that fails on an "email" field (none found in `packages/schema/test`); a dependency lint that blocks ad and analytics packages (none in `eslint.config.js` or `tools`); a Playwright request audit (exists, but `defaultPaths` is only `/`, so `/g`, join, and group screens are not loaded); an e2e test that adds expenses with no billing setting (only two specs exist). The promises themselves hold today (see section 3), but their guards do not.

Fix. Add the three missing guards and extend the runtime audit to a created group and the main screens.

### F13 (Info): Existence oracle on `POST /groups`

Evidence. P3: an existing group ID with a random token gives 409 `group_exists`; a new ID with a token in use also gives 409. Group IDs are UUIDv7 with 74 random bits and travel only in the fragment, and tokens have 128 bits, so this is not exploitable today. It does not match "same 401 for all failures".

Fix (optional). Answer 409 only when the token hash matches; otherwise give the same body as a fresh conflict without telling which part collided, or accept the cost and document it.

### F14 (Info): Global event ID namespace

Evidence. P5: pushing an event whose ID exists in another group gives `id_reuse`. This tells a holder that the ID exists somewhere. A holder could also pre-claim IDs that another group will use, but UUIDv7 IDs cannot be predicted.

Fix (optional). Scope the uniqueness check to the group, or accept and document.

### F15 (Info): Request key names echoed in 400 bodies

Evidence. P9: `Unrecognized key: "<script>"`. Responses are JSON with `nosniff` and the client never renders server text, so no XSS. It conflicts with the comment "Messages come from the schema, never from request data" (request.ts:8).

Fix. Replace `unrecognized_keys` messages with a fixed text, or fix the comment.

### F16 (Info): Rate limiter details

Evidence by reading. `authFailure` uses `check` before the handler and `take` after, so many parallel requests all pass the check. `both()` takes the group token before the IP check, so a request refused by the IP budget still uses group budget. Neither matters for a 128-bit token, but the second lets one throttled member drain the group budget.

### F17 (Info): Migration CLI logs error messages

Evidence by reading. `migrate.ts:38-39` logs `err.message`. Drizzle errors can include SQL and parameters. Migration SQL has no user data, so the risk is low. `main.ts` already logs only the name.

### F18 (Info): Storage counter overhead

Evidence by reading. Each event counts payload bytes plus 256. The real row also holds about ten envelope columns and three index entries. The counter likely undercounts by a constant factor. Counters cannot drift between pushes: they update in the same locked transaction, and duplicates add nothing.

### F19 (Info): CSP and split origin

Evidence by reading. `VITE_API_BASE_URL` and `CORS_ALLOWED_ORIGINS` support an API on another origin, but `connect-src 'self'` blocks it. Document that the CSP must list the API origin in that case.

## 3. Areas checked with no finding

| Area | What holds |
|---|---|
| Token generation | Web: `crypto.getRandomValues`, 16 bytes, base64url, 22 chars. Server checks the canonical form (last char in `[AQgw]`). |
| Token transport | Read only from `Authorization: Bearer` (P15: `?token=` gives 401). Never in path, query, logs, or error text. Fetch sends it only to `API_BASE_URL`. |
| Token storage | Server stores SHA-256 only, unique index, constant-time compare of the hash. No token in any log line. |
| Link and history | `consumeLinkToken` runs before render, removes the fragment with `replaceState` before any await. Link format `/g#t=..&g=..`. `Referrer-Policy: no-referrer` as header and meta. |
| Create retry rule | Retry needs same group ID, same token hash (constant time), and same events at seq 1..n. A stranger cannot claim or overwrite an existing group. |
| 401 handling | Uniform body and `WWW-Authenticate`. Sync engine stops and shows the link problem; join clears the pending link. |
| Group ID confusion | Path ID must equal the token's group (P2a: 401). Event `group_id` must match (P2b: `WRONG_GROUP`). Create events must share one group ID. |
| Invariants | Sums, signs, shares vs split, membership, versions, seq gaps, rollback targets checked in core before insert. `author_kind: system` refused on push (P14). |
| Prototype pollution | `__proto__` in payload refused (strict objects); in envelope stripped; no pollution (P12). Map keys are UUIDs. |
| Deep nesting and size | 200 000 nested arrays give a fast 400 (P11). 1 MB body limit. 200 events per push. |
| Money overflow | Sums and allocation use BigInt; amounts within ±9 999 999 999 999. |
| Other regexes | UUID, token, time zone, currency, SHA-256, device ID, IP helpers are linear (checked up to 200 000 chars). |
| Subset DP | Exact simplify capped at 20 non-zero members (about 10 MB), greedy above. Item split is linear. |
| XSS | No `dangerouslySetInnerHTML`, no `innerHTML`, no user-built `href`. One `style` prop uses CSSOM, allowed by CSP. |
| CSP | `default-src 'none'`, `script-src 'self'`, no inline, no eval; Zod `jitless`; built bundle has no `new Function` or `eval(`; `frame-ancestors 'none'`; `base-uri 'none'`. |
| Service worker | Precaches only built static files. No API caching. `/v1/` excluded from navigation fallback. No token in any cached URL. |
| Third-party origins | None in the built app or `index.html`. |
| Open redirect | Join navigates only to fixed internal routes. The link origin comes from config or the page. |
| CSRF and CORS | No cookies. Same-origin by default, no `*`, preflight from other origins refused. |
| Logging | API logs only fixed messages and error names. Caddy access log discarded. IPs only in limiter maps. |
| Caddy | Headers deferred (because of `-Server`), so they apply to proxied responses. `/g` no-store, shell no-cache. Caddy replaces untrusted `X-Forwarded-For`, and the API takes the last entry. |
| Ports | Postgres and MinIO bound to 127.0.0.1. |

## 4. Promises table check (docs/06-privacy.md section 1)

| Promise | Status | Evidence |
|---|---|---|
| No accounts | Holds | Tables: `groups`, `devices`, `events`. Token hash only (groups.ts schema, token.ts). |
| No email | Partly holds | No email field in any schema. The promised schema test does not exist (F12). |
| No tracking | Holds | No analytics dependency in `apps/web/package.json`. CSP is stricter than the doc (`default-src 'none'`, doc says `'self'`). |
| No third-party scripts | Partly holds | Static scan and runtime audit run in CI. Runtime audit loads only `/` (F12). |
| No ads | Partly holds | No ad dependency. The promised dependency lint does not exist (F12). |
| Receipt images stay on operator hardware | Not applicable yet | M5. No scan code. |
| No paywall on daily entries | Partly holds | No billing code. But quotas are not "only scans and storage": there are caps of 100 000 events and 200 members per group, and rate limits. The promised e2e test does not exist. |
| Export any time | Not yet | M4. No export code. |
| Delete any time | Not yet | M4. `purgeGroup` exists but has no route. |

Data inventory rows checked: token (hash only) holds; IP address (memory only, never on disk) holds in the API, and the Caddyfile discards access logs, but compose does not run Caddy yet; device rows store dates only, holds.

## 5. Accepted by design

These are consequences of "the link is the only key". They are not counted as findings.

| Item | Stated in docs/06-privacy.md? |
|---|---|
| Any holder reads all data and adds, edits, deletes, rolls back. | Yes (section 5). |
| Any holder can write as any member (P13: `author_member_id` of another member accepted). | Partly. Section 5 does not say a holder can act as another member. Add it, with F7. |
| A holder can use up the group's push and pull budgets, so other members get 429 for a while. | No. Add to honest limits. |
| A holder can fill the group quota (100 000 events). At review time the group then accepted no more writes, and there is no delete or reset. Rollback cannot undo this. | No. Add to honest limits, or plan a recovery path. |
| Staged import events that are never committed stay in the log and count toward the quota. | No. Minor. |
| Token readable by any script on the origin and by anyone using the same browser profile. | Partly ("Link is the only key"). Shared-device advice is missing (F11). |
| Link in browser history, chat apps, screenshots. | Yes (honest limits). |
| Server operator can read all data. No end-to-end encryption. | Yes. |
| No PIN and no link rotation at review time. | Both exist now. See the [PIN review](m2-pin-review.md). |
| Far-future or far-past `client_ts` accepted (P7). The log shows `server_ts` for confirmed events. | Not needed. |

## 6. Not reviewed

- No real browser run: CSP enforcement, service worker behaviour, and history cleanup were checked by reading and by the built files only. The `dist` folder may be older than the source.
- No real Postgres or Docker run. PGlite with the real migrations was used. Caddy was not run.
- No dependency vulnerability audit (`pnpm audit` needs network; nothing was installed).
- Memory use of the state cache under F2 was not measured.
- `tests/e2e`, `tools/docs`, i18n text, CSS, and the drizzle `0000_init.sql` were not reviewed in detail.
- Features built after this review (attachments, live stream, scan, worker, export, delete, PIN, rotation). Later reviews cover them.

## 7. Proof scripts used

| Script | Shows |
|---|---|
| `redos.mts` | F1 timing of schema checks. |
| `redos-create.mts` | F1 end to end on `POST /v1/groups` with no link. |
| `fold-quadratic.ts` | F2 pure core fold timing. |
| `api-fold-dos.mts` | F2 end to end push and cold-cache timing. |
| `lockout.mts` | F3 lockout of a valid token. |
| `api-probes.mts` | P1 to P17: F4, F6, F8, F13, F14, F15, and the "no finding" checks. |
| `tz-client.mts` | F4 client crash helper. |
| `system-device.mts` | F7 member event with device `system`. |

The scripts were run from `apps/api`: `./node_modules/.bin/tsx <script>` (use `apps/web` as working directory for `tz-client.mts`).
