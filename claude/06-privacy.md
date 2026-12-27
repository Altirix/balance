# 06 Privacy

> The full privacy reference, for users, operators, and developers. For a short answer in plain words, read "Good to know" in the [user guide](../docs/guide/README.md#good-to-know).

This file says what Balance stores, who can read it, and what leaves the server. It rests on decisions D01, D03, D12, D19, D20, D22, D24, D33, D52, O3, O4, and O8 of [00 Decisions](00-decisions.md).

## 1. The guarantee

| Promise | How we enforce it |
|---|---|
| No account needed | Access uses a 128-bit group link. The server stores only its hash (D01). An account is optional (D52). It has no email, no password, and no name. It holds passkey public keys and hashes only. With single sign-on (D57) it holds the hash of the provider's user ID, never an email or name. |
| No email | No email field in any Zod schema. A schema test fails if a field name contains "email". |
| No tracking | No analytics package. The Content-Security-Policy starts from `default-src 'none'` and allows only the app's own origin, so the browser blocks third-party origins. |
| No third-party scripts | CI loads the built app in a browser. The check fails on any request to another origin. |
| No ads | Same CSP and CI check. A dependency lint blocks ad and analytics packages. |
| Receipt photo read on the device (D33) | The default scan runs an OCR engine in the browser: PaddleOCR on ONNX Runtime Web. When it cannot run on the device, nothing is read and the app says so; the photo is never sent on its own. The photo is read in a worker on the device. No request carries it, and a test checks that the on-device path makes no request to the scan routes. The reader files and models come from the app's own origin, once: about 21 MB. They are pinned by SHA-256 and kept in the browser's Cache Storage. No CDN and no third party is contacted; e2e tests fail on any request to another origin. The processed picture the viewer shows stays in memory until the save. It is kept with the expense only as section 2 says. The text lines that the reader finds are kept only as the review draft in the session storage of the tab, until the expense is saved, the member starts over, the member leaves the group on this device, or the group is deleted. "Back" keeps it until the tab closes. |
| Receipt PDFs and screenshots read on the device | A receipt PDF is opened by pdf.js in a worker on the device ([02 Architecture](02-architecture.md) section 13.6). Its library code and data files come from the app's own origin, never a CDN. A page with text is read from that text. A page that is a picture, and a long screenshot, are read by the device reader like a photo. The PDF file never leaves the device and is never stored. Only when the member compares with the server reader are the rendered page pictures sent, through the same image path as photos, which removes all metadata. The PDF itself and its metadata (author, title, dates, the app that made it) are never sent. A kept receipt picture is the rendered page with the default crop at the totals, like a photo's. |
| Receipt images are processed on the device, by default | The server scan is off by default (D20). The operator can turn on the Claude API provider, or an OpenAI-compatible endpoint. Then the photos of a server scan, which a member starts for each scan, go to Anthropic or to the provider the operator names in `SCAN_OPENAI_SENT_TO` (section 3). The app shows that name, from `sent_to` of `/v1/scan/status`, before anything is sent. A new server provider must add its own row here and say where the photos go before it ships ([Developer guide](../docs/guide/developer-guide.md), "Adding a receipt reader"). |
| No paywall on daily entries | Quotas apply only to scans and storage. An e2e test adds expenses with no billing setting. |
| Export any time | CSV, PDF, and JSON export work with no condition. A round-trip e2e test guards it. |
| Delete any time | Any member with the link (and the PIN, when set) deletes the group in Settings after typing its name. All rows and files go. The link then returns 410 "group deleted" and every device removes its copy. An e2e test checks it. |
| Abandoned groups do not stay forever | A group with no member activity for 24 months is deleted, after a 30 day warning in the app (O3). |

## 2. Data inventory

| Data item | Where stored | Why | Retention | Who can see it |
|---|---|---|---|---|
| Group name, member names | Server database and device | Show the group | Until group delete, or inactive limit (O3) | Link holders, server operator |
| Last member activity, retention warning time, delete mark | Server database, group row | Inactive group retention (O3), and 410 while a delete finishes | Same as group | Server operator. The app shows only the planned deletion date. |
| Operator tool (`balance-admin`) | Nothing of its own. It reads the tables above. It keeps no log and no copy. | Let the operator list groups, check sizes, delete a group, and make a group | Not stored | Server operator |
| Account: passkey public keys, credential IDs, labels, recovery code hash, session hashes, dates (D52) | Server database | Optional sign-in that locks a member | Until the person deletes the account. Sessions and passkeys can be removed one by one. With `SSO_ONLY=true` there is no sign-out (D62): a session stops working after `SSO_SESSION_DAYS`. | Server operator. Passkey labels show only to the account. |
| Member links, admins, claim code hashes, resets, security log (D52) | Server database | Lock a member, hand out claims, reset a lost account | Same as group. A link also goes when the account is deleted. | Link holders see which members are linked, the admins, resets, and the log. Never the account ID. Server operator. |
| Single sign-on link: SHA-256 of the provider issuer and user ID, link and last use dates; sign-in flow state for 10 minutes (D57) | Server database | Sign in with the operator's provider | Until the person unlinks it or deletes the account. A flow goes once used or expired. | Server operator. The provider knows when a person signs in to Balance. |
| Tombstone: SHA-256 of the group ID and of the last token | Server database | Answer 410 to late requests. Stop the same group ID from coming back. | Kept for good. No name, no date, no content. | Server operator (hashes only) |
| Events (expenses, shares, settlements, rollbacks) | Server database and device | Balances, log, sync | Same as group | Link holders, server operator |
| Comments on expenses (D60) | Server database and device, in the events | Talk about an expense where it is | Same as group. A deleted comment no longer shows in the app; its event stays in the log, and in a full copy, until the group is deleted. | Link holders, server operator |
| Group link token | Full token in the link on devices. Server stores the hash only. | Access key | Until link rotation or group delete | Link holders |
| Public demo group (D36, only with `DEMO_GROUP=on`) | Server database: the group as above, and its token in clear in `demo_group` | Let anyone try the app from the start page | Until the next reset (every 6 hours by default), then deleted like any group | Everyone who opens the start page. Do not put real data in it: the app says so on every screen. |
| Group PIN (when set) | Server stores a salted scrypt hash. Devices never store it. | Guard a leaked link | Until changed or group delete | Nobody (hash only) |
| PIN grant | Device keeps it. Server stores its SHA-256 hash with the device ID and a date. | Skip the PIN on a device that entered it | Until PIN change, PIN removal, link rotation, or group delete | Nobody (hash only) |
| Notification subscription: push address, its public key and secret, the member, the chosen kinds, and the last reminder (who asked, when) (D61) | Server database | Send notifications to a device that asked for them | Until the device turns them off or leaves the group, the push service says it is gone, the PIN or link changes, or group delete | Server operator. Link holders see only which members take reminders. |
| Notification key pair of the server (D61) | Server database | Prove to push services who sends | Kept for good | Server operator |
| Device ID | Device and event records | Mark who made each event (D02) | Same as group | Link holders, server operator |
| Selected member | Device only | Skip "Who are you?" | Until the user clears site data | The user |
| Payment handles | Server database and device | Build payment links (D22) | Same as group | Link holders, server operator |
| Attachments | Object storage, and a row for each file in the database (size, hash, type, pixel size, upload time) | Keep receipts, count the quota | Same as group. A file that never got its event is deleted after 24 hours. A removed photo is no longer served, and is deleted 30 days after its removal. | Link holders, server operator |
| Kept receipt pictures | Attachments of the expense, as above. The item split names them and holds a box for each line (display data). | Let every member check where each line came from | Same as group, or until 30 days after a member removes the picture (not served from the removal on) | Link holders, server operator |
| Exchange rates | Server database and device cache | Convert currencies | Kept with the expenses that use them | Everyone (public data) |
| Item names sent to the LLM | Server memory during the call, and the same provider as the server scan. Never the database or a log. | Readable names for shorthand (D65) | Dropped when the answer is sent. What the provider keeps is set by its own terms. | Server process and the provider. |
| Receipt scan image | Server memory during the scan job, and the Claude API of Anthropic or the operator's OpenAI-compatible endpoint. Never the database, object storage, or a log. | Read items (D20) | The image is dropped when the inference ends. The draft is deleted at its first read, or 10 minutes after the job was made. A group delete or a link rotation drops the jobs of the group at once. An upload that was still arriving then queues no job. A restart drops all of it. What Anthropic, or the endpoint and the provider behind it, keeps is set by their own terms. | Server process and the provider. |
| Hosted scan key | `config/api.env` on the server, and the API process memory | Call the hosted provider | Until the operator removes it | Server operator. Never logged, never sent to a device. |
| IP address | Rate-limit memory only | Stop abuse (D25) | Short window. Never written to disk. | Server process |

## 3. Data flows that leave the server

The default scan (D33) reads the photo on the device and sends nothing. The server scan is off by default. The operator can turn it on with one of two providers. The Claude API provider sends the photos to Anthropic. The OpenAI-compatible provider sends them to an endpoint the operator sets, and on to whoever serves the model there. This is the one scan flow that leaves the server. It is in the table below.

Scan jobs live in the memory of one API process. Run one API process, or route each client to one process.

```mermaid
flowchart LR
    DEV["Device (browser)"]
    SRV["Balance server"]
    RATE["Rate provider (Frankfurter)"]
    CLAUDE["Claude API (Anthropic), hosted scan only"]
    PAY["Payment app on the device"]
    PUSH["Push service of the browser"]

    DEV <-->|"Group data over HTTPS"| SRV
    SRV -->|"Date and currency codes only. No personal data."| RATE
    RATE -->|"Public rates"| SRV
    SRV -.->|"Receipt photos of one scan. Off by default."| CLAUDE
    CLAUDE -.->|"Items and totals as JSON"| SRV
    SRV -.->|"Encrypted notification. Off until a device asks."| PUSH
    PUSH -.->|"Encrypted notification"| DEV
    DEV -->|"Deep link: handle and amount. Opened on the device."| PAY
```

| Flow | Starts at | Data that crosses | Data that never crosses | Control |
|---|---|---|---|---|
| Rate fetch | Worker | Date, base currency code, the provider key (`ECB`), and with `RATES_FALLBACK=blend` a list of currency codes; a fixed User-Agent. The provider also sees the server's own IP address. | Group data, IP of users, cookies | Worker only. Browsers never call the provider; they read the server's `GET /v1/rates`. `RATES_ENABLED=false` turns it off. |
| Payment link | Device | Payee handle, amount | Anything to our server | Link opens on the device. The server is not involved. |
| Item names for the LLM | API, on a tap on "Name items with the LLM" | The names of the items that were not worked out, on the scan or on the group's saved receipts, as the receipt prints them, and fixed instructions. The operator's API key and the server's own IP address. | Photos, prices, the shop, group and member names, the group link, device IDs, user IP addresses | Only where the hosted scan is on. The row says that only the names go, and names the provider. Never by itself. |
| Hosted receipt scan | API, for one scan job | The photos of that scan, in order, and fixed reading instructions. The operator's API key. The provider also sees the server's own IP address. A receipt photo can show personal data: the shop and its address, the date and time, what was bought, and often the last digits of a card or a loyalty number. | Group name, member names, the group link, other events, user IP addresses, device IDs | Only with `SCAN_PROVIDER=anthropic` or `openai-compatible` in the operator's `config/api.env`. With `openai-compatible` the photos go to the operator's endpoint and the provider behind it, named to members by `SCAN_OPENAI_SENT_TO`; a gateway may log requests unless the operator turns content logging off. Off by default. Each scan is a choice of the member in the app: "External LLM". The on-device reader is the default and sends nothing. The server does not store the photos after the job. Anthropic's own terms set what it keeps. Photo budgets per IP and per group cap the volume. |
| Single sign-on (D57) | API, when a person picks "Continue with" the provider, or opens Your account signed out with `SSO_ONLY=true` | The client ID, the redirect address, a PKCE challenge, state and nonce; then the one-time code, the client secret and the PKCE verifier. The provider sends back an ID token with its user ID. | Group data, members, names, emails. Balance asks for the `openid` scope only (plus `groups` when `SSO_ALLOWED_GROUPS` is set). | Off until the operator writes `config/sso.env`. The provider is the operator's own. |
| Notification (D61) | Worker, for a device that turned them on | To the push service of the browser (Google, Mozilla, Apple or Microsoft): the device's push address, the size and time of the message, and the project address. The message is encrypted for the device. The service also sees the server's own IP address. | The text of the message in clear, the group, the member, the link | Off until a person turns them on for a device. The operator can turn them off with `PUSH_ENABLED=false`. |

Comparing the two readers adds no new flow. "Compare with the LLM" (or "Compare with the external LLM" after a reload) sends the photos like any other server scan. It never starts by itself. The app shows the same words as the capture view first. They say when the photos go on to Anthropic, or to the provider the server names. Nothing is sent until the member taps "Send the photos and compare". Turning on both readers on the capture screen is off by default and asks again before the photos go. "Compare with on-device OCR" sends nothing. Both readings and the choices stay in memory with the scan's draft. The expense keeps the final lines, and the kept pictures of section 3b. The photos for the server get the same re-encode as attachments. It removes all metadata (place, time, camera) before they leave the device.

## 3a. Group delete and inactive groups

| Question | Answer |
|---|---|
| Who can delete a group? | Any link holder, with the PIN grant when a PIN is set. They type the group name to confirm. |
| What goes? | Every event, member, expense, file, PIN grant, device date, and recurring bill row of the group. Files go from object storage too. |
| What stays? | Two hashes in the tombstone, and copies in backups until the backup cycle ends (section 7). |
| What do other devices do? | On the next pull, push, or stream they get 410 and remove the group and its data, also changes not sent yet. They show "This group was deleted". |
| What counts as activity for O3? | An accepted event by a member, or a tap on "Keep group". Reads and recurring posts by the worker do not count, so a recurring bill cannot keep an abandoned group alive. |
| When is an inactive group deleted? | After 24 months with no activity, and at least 30 days after the warning was first recorded. The app shows "This group will be deleted on DATE unless someone adds an entry" with "Keep group". |
| Are read times stored? | No. The server never stores when a group was read. |

The operator sets the periods in the `retention` section of `config/limits.json`, or turns retention off.

## 3b. Kept receipt pictures

After any scan, Scanned receipt offers "Keep the scanned lines". Kept pictures are uploaded to the server and stored with the expense, where everyone in the group can see them. The screen says so at the choice, before the save. This is separate from reading: a photo read by the server is not stored by the scan, only by this choice.

| Question | Answer |
|---|---|
| What is kept by default? | After a reading on the device: the processed picture, the flattened, straightened picture the reader read, is kept unless the member turns the choice off. Not the original photos: "Keep the original receipt" is off by default. After a reading on the server: nothing, unless the member turns the choice on. Then the photos as taken are kept. |

| What can it show? | The shop, the items and prices, the totals, and what is printed between them. |
| What is left out by default? | Everything under the totals: the payment slip, card digits, merchant and membership numbers. When the reader found no totals, the whole receipt is kept and the screen says so. "Keep the whole redacted receipt" keeps it all. The part above the first item is left out too. |
| How is it stored? | As photos of the expense: one picture of the receipt, at most 1600 px wide (12,000 px long), WebP or JPEG, with all metadata removed, through the normal photo checks and limits. The expense records which photos are receipt pictures and where each line sits on them. |
| Who can see it? | Every member of the group (anyone with the link and the PIN, when set) and the server operator. |
| Can it be removed? | A member removes it like any photo. From then on the server no longer serves it to anyone. For 30 days it is kept, so an undo in the activity log can bring it back. Then the server deletes it. A copy that a device already showed stays on that device until the app clears its photo cache or the member leaves the group there. The lines show no peek. A JSON restore does not bring pictures back. |
| Can it be turned off? | Yes. "Keep the scanned lines" off keeps no picture. |
| The demo group | Keeps no pictures. Scanned receipt says why in place of the choice. |

## 3c. The operator tool

The server operator can already read the database. `balance-admin` adds convenience, not new access. It reads nothing that a database query could not read. It never prints token hashes, grant hashes, PIN hashes, or the database URL. It cannot make a join link for an existing group, because only a hash of the token is stored.

| What the operator can list | Detail |
|---|---|
| Per group | ID, name, created date, time of the newest event, member counts, expense count, event count, bytes of events and files, whether a PIN is set, and the state. |
| Per group, in `show` | Member names, currencies used, counts by event type, open import batches. No expense text, amount, payment detail, or photo, unless the operator asks for the last events and sees the warning. |
| For the instance | Groups by state, totals against the caps, and groups created per month. |

`groups create` prints the join link of a new group once, and does not store or log it. `groups delete` uses the same delete as a member does. `GROUP_CREATION=operator` lets only the operator create groups. It changes who can start a group, and nothing about what the server stores.

## 4. What we never collect

| Item | Status |
|---|---|
| Email address | Never |
| Phone number | Never |
| Real name (member names are free text the group chooses) | Never required |
| Account password | Never. An account signs in with passkeys (D52), or at the operator's own sign-on provider (D57). |
| Location, including photo EXIF data | Removed on the device before upload (D19) |
| Contacts list | Never |
| Advertising ID | Never |
| Cookies for tracking | Never |
| Analytics events | Never |
| Browsing history on other sites | Never |
| Payment card or bank data | Never. Payment apps handle payment. |

## 5. The group link is the key

| Question | Answer |
|---|---|
| Who holds access? | Anyone with the link. |
| What can a holder do? | Read all data. Add and edit expenses. Record settlements. Roll back events. Upload attachments. Change member names. |
| What can a holder not do? | Read other groups. Read the token hash. Erase the log by rollback (D05). |
| Who is a holder in the log? | The member the holder selects. The server does not check it. A holder can act as any member. |
| What does the PIN add? | A device that opens the link must enter the PIN first (D03). The PIN is a guard, not encryption. The server operator can still read the data. |
| What does "Leave group on this device" do? | It removes the token, grant, and group data from this device only. It warns first when changes are not sent yet. |
| What if the link leaks? | Follow the steps below. |

```mermaid
flowchart TD
    L["Link leaks"] --> P["Set a PIN (D03)"]
    P --> R["Get a new link in Settings"]
    R --> O["Old link stops working and all PIN grants end"]
    O --> S["Share the new link with members only"]
    S --> M["Members paste the new link and enter the PIN"]
    M --> A["Check the activity log for unknown changes"]
    A --> B{"Bad events found?"}
    B -- "yes" --> RB["Roll back to a clean state (D05)"]
    B -- "no" --> DONE["Done"]
    RB --> DONE
```

## 6. Draft user-facing privacy statement

> You need no account to use Balance. We do not ask for your email. An account is optional. It only locks your name and payment details, and it uses a passkey, not a password. We keep your group data on our server so all members see the same balances. Your group link is the key. Share it only with members. We run no ads, no analytics, and no third-party scripts. You can export your data at any time. You can delete your group at any time. Receipt scan is optional. By default the photo is read on your device and sent nowhere. If this server offers "External LLM", the photo goes to our server, which sends it on to be read by the service the app names before you send (for example the Claude API of Anthropic). When the photo was read on your device first, the text it read goes with it. A receipt can show personal data, such as the last digits of a card. Our server does not keep the photo after the scan, unless you choose to keep the photos with the expense. You always review the result before you save. We do not encrypt group data end to end yet. The server operator can read it.

## 7. Honest limits

| Limit | What it means | What limits the harm |
|---|---|---|
| No end-to-end encryption in v1 (O4) | The server operator can read group data. Recurring bills and scan need server access. | Each group can be exported and deleted by its members. |
| Server operator access | A self-hoster or host admin with database access can read events. | Anyone can run their own server. |
| Accounts link groups (D52) | One account can be linked to a member in many groups. The server operator can see which groups one account is in. Link holders cannot. | Accounts are optional. A person can use a separate account for each group, or none. |
| Passkeys are tied to one web address (D52) | A passkey works only on the address it was made on. If the operator moves Balance to a new address, each person must recover with the recovery code. | The operator sets `PASSKEY_ORIGIN` once. The recovery code works on any address of the same server. |
| A lock is not end to end (D52) | The server operator can still change any member in the database. | The security log shows every account action. Anyone can run their own server. |
| IP addresses in rate-limit memory | The server sees IP addresses to limit abuse. They stay in memory for a short window. | The shipped Caddyfile keeps no access log. |
| Link is the only key | Anyone who gets the link sees the group. A PIN is a guard, not encryption. | PIN and link rotation exist. |
| A link holder can set a PIN | A holder of a leaked link with no PIN set can set a PIN and lock out members who have no grant. | Same trust as today: a holder can already change all data. The operator can clear `pin_hash`. |
| Wrong PINs can block new devices for a while | A holder of a leaked link can use up the group PIN budgets (wrong PINs and PIN checks). Devices that already entered the PIN are not affected. | A member with a grant rotates the link. That refills the group budgets. |
| Grant device ID is a claim | The server keeps the device ID of a grant as information only. Grants are keyed by their hash, so a claimed device ID cannot replace another device's grant. At the grant cap a PIN holder can push out the oldest grants, slowly, under the PIN check budget. | A member changes the PIN or rotates the link. |
| Link exposure outside our control | Chat apps, browser history, and screenshots can expose a link. | `Referrer-Policy: no-referrer`. User advice in the app. |
| Accuracy of a scan | Any reader can miss items or misread prices. | Review is mandatory. The user edits every value. Manual entry always works. Both readers flag a line far above the others, also when the total matches it. A device that cannot run the reader gets no reading, never a poor one (D35). |
| Look-alike member names | An import file can add a member whose name looks like another ("Аlice" with a Cyrillic letter). | The import wizard warns with `LOOKALIKE_NAME` before Confirm. A short table of common look-alikes, not the full Unicode list. The add member form and the rename form show the same warning, and never block the name. |
| Scan images in server memory | The operator can see receipt images in memory during a server scan. | The server keeps no image after the job. |
| Hosted scan sends photos to a third party | With `SCAN_PROVIDER=anthropic`, the photos of each server scan go to Anthropic. With `openai-compatible`, they go to the operator's endpoint and the provider behind it. A receipt can show personal data, such as partial card numbers. The app cannot tell which provider the operator chose until the client reads `provider` from `/v1/scan/status`. | Off by default. The member starts each server scan. The on-device reader is the default. The operator should tell the members before turning it on. |
| Backups | A deleted group can stay in backups until the backup cycle ends. | State the backup cycle in the hosting terms. |
| Delete is for everyone | Any link holder can delete the group for all members. A leaked link with no PIN can do it too. | Set a PIN. Export often. The typed name stops mistakes, not attacks. |
| Unsent changes are lost on delete | A device that was offline loses its pending changes when it learns of the delete. | The delete dialog counts the unsent changes of the deleting device and offers the export. |
| Rollback keeps history | A rollback hides a change. It does not erase the event (D05). Only group delete erases. | Deleting the group erases every event. |
| Device ID links events | One device ID ties together the events from one browser. | The ID is random. It holds no personal data. |
| No proof of identity | Member selection and device IDs are claims from the device. A link holder can record an event in the name of any member. | Share the link with members only. The activity log shows each change. Rollback repairs it (D05). |
| Third-party payment apps | Payment apps have their own privacy rules. | The link opens on the device. We receive nothing. |
