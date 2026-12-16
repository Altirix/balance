# 00 Decisions

This file is the source of truth. All other documents obey it.

## 1. Document rules

| Rule | Value |
|---|---|
| Language | Simplified English, loosely ASD-STE100 |
| Sentence length | 20 words maximum |
| Voice | Active. One instruction for each sentence. |
| Terms | Use only the glossary terms. One word, one meaning. |
| Visual share | About 80% diagrams, tables, images. About 20% prose. |
| Diagrams | Mermaid in Markdown. SVG files in `docs/img/`. |
| Punctuation | No em dashes. |

## 2. Glossary

| Term | Meaning |
|---|---|
| Group | A set of members who share expenses. |
| Group link | The secret URL that gives access to one group. |
| Member | A named person in a group. Not an account. |
| Device | One browser installation. It has a random device ID. |
| Expense | A cost that one or more members paid. |
| Payer | A member who paid for an expense. |
| Participant | A member who has a share of an expense. |
| Share | The part of an expense that one member owes. |
| Split method | The rule that makes shares: equal, exact, percent, weight, item. |
| Preset | A saved split for a group. |
| Recurring bill | A schedule that posts expenses automatically. |
| Balance | What a member is owed (+) or owes (-) in the base currency. |
| Transfer | A suggested payment from the simplification. |
| Settlement | A recorded payment between two members. Can be partial. |
| Base currency | The one currency in which a group shows balances. |
| Rate | The exchange rate from an expense currency to the base currency. |
| Active period | The dates between a member's join date and leave date, inclusive. |
| Event | An immutable record of one change. |
| Rollback | A new event that restores an earlier state. |

## 3. Feature IDs

| ID | Feature | Status |
|---|---|---|
| F01 | Group link, no accounts | Built |
| F02 | Debt simplification | Built |
| F03 | Flexible splits (equal, exact, percent, weight, item) | Built |
| F04 | Multi-currency with automatic rates | Built |
| F05 | Recurring bills | Built |
| F06 | Dynamic roster (join and leave dates) | Built |
| F07 | Presets (default splits) | Built |
| F08 | Activity log and rollback | Built |
| F09 | Receipt and photo attachments | Built |
| F10 | Offline and PWA | Built |
| F11 | Payment deep links | Built |
| F12 | Partial settlements | Built |
| F13 | Export (CSV, PDF, JSON) and Splitwise import | Built |
| F14 | AI receipt scan | Built |
| F15 | Category and spending summaries | Built |
| F16 | Privacy and ad-free guarantee | Built |

## 4. Architecture decisions

| # | Topic | Decision | Reason |
|---|---|---|---|
| D01 | Access | The group link holds a 128-bit random token. The server stores only its hash. The token sits in the URL fragment. | No accounts. The link is the key. A fragment stays out of server logs. |
| D02 | Identity | On first open, the user selects a member ("Who are you?"). The device keeps the selection. | Zero friction. The log records member and device. |
| D03 | Optional guard | A group can set a PIN. A read-only link is a later option. | Protection if a link leaks. |
| D04 | State model | Event log. Each change is an immutable event. Current state is a projection. | One model gives audit log, rollback, and offline sync. |
| D05 | Rollback | A rollback is a new event. No event is deleted. | History stays complete. |
| D06 | Sync | The client makes events with UUIDv7 IDs. Push is idempotent. The server assigns a sequence number. | Safe retry after lost signal. |
| D07 | Conflicts | Last writer wins for each entity. The server sequence number sets the order. The log keeps both versions. The UI shows a conflict notice. | Simple. No silent data loss. |
| D08 | Live update | Server-Sent Events for each group. | Simple. Works through proxies. |
| D09 | Money | Integer minor units and an ISO 4217 code. No floating point. | Exact sums. |
| D10 | Rounding | Largest remainder method. Shares always sum to the expense total. Ties go to the lowest member ID. | No lost pennies. |
| D11 | Currency | Each expense keeps original amount, currency, rate, and base amount. The rate locks on the expense date. A user can override it. | History does not change when rates change. |
| D12 | Rates | Provider adapter. Default: Frankfurter (ECB daily). Second provider for other currencies. Manual rate always possible. On a day with no published rate, use the last earlier rate. | Free. No key. No tracking. |
| D13 | Offline rates | Offline, the client uses the last cached rate and marks it provisional. Sync replaces it. Sync never replaces a manual rate. | Travel use. |
| D14 | Roster | A member has active periods (join date, leave date). A member is never deleted. | History stays correct. |
| D15 | Default participants | For an expense on date D, the default participants are the members active on D. | Join and leave dates work automatically. |
| D16 | Simplification | Net balances first. Exact minimum transfers with subset dynamic programming up to 20 members. Greedy above that. | The exact problem is NP-hard. Groups are small. |
| D17 | Where logic runs | Split, balance, and simplification logic is one pure TypeScript package. Client and server share it. | Works offline. One implementation. |
| D18 | Recurring bills | A server worker posts expenses as events from author "system". Frequencies: weekly, monthly, yearly. Day 31 clamps to month end. The worker catches up missed runs. Each run date derives from the start date. A bill posts one time for each period. | Bills post without a device online. |
| D19 | Attachments | The client resizes images to 1600 px WebP and removes EXIF data. Object storage keeps the files. | Small uploads. No location leak. |
| D20 | Receipt scan | Reading on the device is the default (D33). The server scan is optional, off by default, and the member chooses it for each scan. The operator picks one of two runtimes. Own GPU: a local vision model, and the photos stay on the operator's network. Hosted: the Claude API of Anthropic, and the photos go to Anthropic to be read. Both runtimes take one or several photos of one receipt, as far as the operator allows. The app says plainly where the photos go before it sends them. The model returns items, tax, tip, total. The user reviews before save. | Privacy first, with a better reader for long receipts when the operator accepts it. On one long warehouse receipt of 56 lines, the device reader got 47 lines and the small hosted model got all 56. |
| D21 | Item assignment | The user selects items from the receipt and assigns each item to one or more members. Any member can assign items for any member. Tax, tip, and discounts are distributed in proportion to assigned items. Each item needs a member before save. | Standard fair rule. One person can split a full receipt. |
| D22 | Payment links | A member can store payment handles. The app builds a link with the amount. After the tap, the app asks "Mark as paid?". | One tap. Settlement amount stays editable. |
| D23 | Summaries | Fixed category list plus custom categories. Charts compute on the client. | Works offline. No server analytics. |
| D24 | Privacy | No accounts, no email, no analytics, no third-party scripts, no ads. | F16. |
| D25 | Abuse control | Rate limits and a storage quota for each group. | No accounts to ban. |
| D26 | Link rotation | A member can rotate the group link. The old token stops at once. | Recovery after a link leak. |
| D28 | Time zone | Each group has one time zone. All dates use it. | Join dates and bill dates need one calendar. |
| D29 | Author | An event author is a member or "system". | Recurring bills have no member author. |
| D30 | Import rollback | A rollback of an import archives the imported members. It does not delete them. | D14 stays true. |
| D31 | Refunds | A refund is an expense with a negative amount. One expense has no mixed signs. | A refund cancels the original expense exactly. |
| D27 | Group delete | A member can delete the group and all its data. The app asks for confirmation. | The user controls the data. |
| D32 | Export | CSV, the print summary, and the JSON copy are made on the device. The PDF is a print page (`/more/export/print`) that the browser prints with "Save as PDF". No PDF library is added. A JSON restore always makes a new group and sends the history through the normal push path. Photos are not in the file, only their details. | No new dependency, no request to a server, and the server stays the judge of every event. |
| D34 | Who creates groups | By default anyone can create a group in the app (`GROUP_CREATION=open`). An operator can set `GROUP_CREATION=operator`. Then `POST /v1/groups` answers 403 `group_creation_closed`, and the operator makes groups in a terminal with `balance-admin groups create`. | A private server should not let strangers fill it. The default stays open, so nothing changes for a server that does not set it. D01 is unchanged: the link is still the key. |
| D33 | On-device receipt scan | The default scan reads the receipt on the device. An OCR engine in the browser (Tesseract compiled to WebAssembly) finds the text lines. The pure text parser in core (`parseReceiptText`) turns them into the same draft as the server scan, so the review screen is the same. English only at first; a new language is one keyword table and its tests. The server GPU scan (D20) stays optional: the app uses it when the operator enabled it. On the on-device path the image never leaves the device. One new dependency, the OCR engine, with its files served from the app's own origin. The content security policy gains `wasm-unsafe-eval`. | Every instance can scan, also without a GPU. Better privacy. No cost for each scan. |

## 5. Recommended stack

| Layer | Choice |
|---|---|
| Repository | pnpm workspace monorepo, TypeScript |
| `packages/core` | Pure domain logic: splits, balances, simplification, rates, roster |
| `packages/schema` | Zod schemas for events and API |
| `apps/web` | React, Vite, vite-plugin-pwa (Workbox), Dexie (IndexedDB) |
| `apps/api` | Hono on Node.js, Drizzle ORM |
| `apps/worker` | Recurring bill scheduler, rate fetcher |
| Scan runtime | Local vision model server on a GPU (Ollama). Optional service. |
| Database | PostgreSQL |
| Files | S3-compatible object storage (MinIO for self-host) |
| Deploy | Docker Compose. Each config in its own file. |
| Test | Vitest, fast-check (property tests for money), Playwright |

## 6. Closed and open decisions

| # | Question | Status | Decision |
|---|---|---|---|
| O1 | Licence | Closed | PolyForm Noncommercial 1.0.0, self-hostable |
| O2 | Funding without ads or paywalls | Closed | Donations. The local scan has no cost for each scan. A quota protects GPU time. The hosted scan costs the operator for each photo, and a photo budget limits it. |
| O3 | Inactive group retention | Closed | Delete after 24 months with a warning banner |
| O4 | End-to-end encryption | Closed | Not in v1. It blocks server recurring bills and scan. |
| O5 | Second rate provider | Open | None chosen yet. Frankfurter is the only provider. |
| O6 | Frontend framework | Closed | React |
| O7 | Base currency change after group creation | Closed | Not in v1 |
| O8 | Receipt images go to an external vision model provider | Closed | Only when the operator chooses the hosted runtime and the member starts the scan. Off by default. The device reader stays the default (D20, D33). |
| O10 | Local vision model and runtime | Open | Ollama with an OpenAI-compatible API. Model set in `config/scan.env`. Choose the model with a test on real receipts (`tests/eval`). |
| O9 | Log snapshots for fast first load of large groups | Closed | Add when a group passes 5,000 events |
