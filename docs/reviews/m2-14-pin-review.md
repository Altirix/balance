# M2-14 Security review: group PIN, link rotation, PIN grants

Date: 2026-12-04. Scope: `apps/api` routes, auth, rate limits, and store code of the group PIN (D03) and link rotation (D26), the PIN grant table, the recurring worker append path, and `apps/web/src/group/security.ts` with the client database schema.
Method: an independent review with proof-of-concept tests, then a fix round. Each proof became a regression test that asserts the fixed behaviour.

## Result in one line

No Critical or High finding. Two Medium and seven Low or Info findings. All are closed.

## 1. Findings

| ID | Severity | Area | State | Fix or reason |
|---|---|---|---|---|
| R1 | Medium | PIN rate limits, `routes/group-security.ts`, `security/rate-limit.ts` | Closed | Every request that runs scrypt uses one token of `pinCheckPerIp` and `pinCheckPerGroup`, and nothing gives it back. At most `pinHashSlots.running` hashes run at once, `pinHashSlots.queued` wait, the rest get 429 before any hash. Unlock is behind the push limiter: the IP bucket of push and an unlock bucket of the group, not the sync bucket (F3). |
| R2 | Medium | Push after a credential change, `db/event-store.ts`, `routes/events.ts` | Closed | The append checks the token hash and, when the group has a PIN, the grant again after the group row lock. It fails with 401 or `pin_required`. The worker uses an explicit typed `SERVER_CALLER`. The API sets `requestTimeout` and `headersTimeout` from config (30 s). |
| R3 | Low | Limiter eviction, `security/rate-limit.ts` | Closed | The four PIN limiters fail closed: they never drop a bucket that is not full again. When the map is full, a new key gets 429 until a bucket refills. |
| R4 | Low | Grant overwrite, `db/group-security.ts` | Closed | Grants are keyed by (group, grant hash), migration `0004_pin_grants_by_hash`. The device ID is information only. An unlock adds its own grant and never replaces another one. |
| R5 | Low | Grant cap | Closed | At `maxPinGrantsPerGroup` the oldest grant (by the new `id` column) is dropped. The `pin_devices_full` error is gone. Filling the cap needs the PIN and the check budget. |
| R6 | Low | "Leave group", web schema | Closed | Client schema version 3 adds an indexed `group_id` to `attachments` and `blobs`, filled from the expense on upgrade. Leave deletes by `group_id`. |
| R7 | Info | Grant uniqueness | Closed | Uniqueness is (group_id, grant_hash). The global unique index is gone. |
| R8 | Info | Credential recovery race, `group/security.ts` | Closed | `next_call_until` is saved with the new pair. A refusal drops the pair only for a check sent after the server answered the call, or after 60 s. |
| R9 | Info | "Leave group" | Closed | Leave also deletes the sync lock row of the group from `meta`. |

### Residual risk, accepted

| Item | Why it is accepted |
|---|---|
| A stranger with the link can use up the PIN budgets of a group | New devices wait. Members with a grant are not touched. A link rotation refills the group budgets. Same as before the fix. |
| An attacker with many addresses can fill the PIN limiter maps | New keys get 429 until buckets refill (at most the budget window). Each bucket needs a valid group token. Sync is not touched. Failing open would refill the budget of the attacked group. |
| A PIN holder can push out the oldest grants at the cap | It needs the PIN and is slow under the check budget. The PIN holder is a member. A PIN change or rotation resets all grants. |
| The unlock route uses the push IP bucket | People behind one shared address share it, as for push (F3 accepted residual). The group part is a separate unlock bucket. |

## 2. Checked and found sound

| Item | Evidence |
|---|---|
| Every group route enforces the grant | `GET /groups/:id`, `GET` and `POST /groups/:id/events`, `POST /pin`, `/pin/remove`, `/link` use `groupAuth` with `requireGrant`. Only `/unlock` takes the token alone, by design. |
| Grants are bound to their group | `findGrant` and `grantExists` filter by `group_id` and the grant hash. Test: R7 in `group-security.test.ts`. |
| Rotation and PIN change are atomic under the row lock | `lockGroup` takes `FOR UPDATE` and checks the token hash and PIN hash in the same transaction as the change and the grant delete. |
| Errors are uniform | One 401 body for every auth failure. One 403 `pin_required`. A fixed 400 for PIN bodies that echoes nothing. One 429 body with `Retry-After`. |
| No secret in logs, URLs, or responses | Secrets are only in headers and JSON bodies. Test: "never puts a PIN, token, or grant in a response or a log". |
| scrypt runs off the main thread | `node:crypto` `scrypt` with a callback runs on the libuv thread pool. The stored cost is capped. |

## 3. Regression tests

| ID | Test |
|---|---|
| R1 | `apps/api/test/routes/group-security.test.ts`: "R1: right-PIN unlocks use a budget that nothing gives back", "R1: the group check budget holds across addresses and a rotation refills it", "R1: unlock is behind the push limiter, in buckets apart from the group sync budget". `apps/api/test/security/rate-limit.test.ts`: "PIN work (R1)" block. |
| R2 | `group-security.test.ts`: three "R2: a push that passed auth before ..." tests. `apps/api/test/db/event-store.test.ts`: "R2: a client caller is checked under the row lock; the server caller needs no credential". `apps/api/test/config.test.ts`: request timeouts. |
| R3 | `group-security.test.ts`: "R3: filling the key map cannot refill a used PIN budget (fail closed)". `rate-limit.test.ts`: "R3: fail closed never drops a bucket in use". |
| R4 | `group-security.test.ts`: "R4: an unlock with the device ID of another device does not touch its grant". |
| R5 | `group-security.test.ts`: "limits the grants of one group: at the cap the oldest grant is dropped (R5)". |
| R6 | `apps/web/test/db.test.ts`: "schema version 3 (review R6)". `apps/web/test/group-security.test.tsx`: "R6, R9: leave deletes ...". |
| R7 | `group-security.test.ts`: "R7: the same grant may exist in two groups; each opens only its own group". |
| R8 | `group-security.test.tsx`: two "R8: ..." tests. |
| R9 | `group-security.test.tsx`: "R6, R9: leave deletes ...". |
