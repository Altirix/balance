# 00 Decisions

> Part of the developer docs, which describe how Balance is built. Start with the [developer guide](../docs/guide/developer-guide.md). To use the app, read the [user guide](../docs/guide/README.md).

This file holds the glossary, the feature IDs, and the decisions that shape Balance.
Other documents refer to them by ID. Features are F01 to F16, decisions D01 to D37 and D39 to D65, and questions O1 to O10.

## 1. Glossary

| Term | Meaning |
|---|---|
| Group | A set of members who share expenses. |
| Group link | The secret URL that gives access to one group. It holds the group token. |
| Link holder | Anyone who has the group link (and the PIN, when one is set). The server cannot tell link holders apart, except by account. |
| Member | A named person in a group. A member can be linked to one account (D52). |
| Account | An optional sign-in for one person, with passkeys and a recovery code. It has no email and no password (D52). |
| Linked member | A member linked to an account. Only that account can change its name and payment details (D52). |
| Group admin | A linked member who can make claim links for free members and add admins. The first linked member is the first admin (D52). |
| Claim link | The group link plus a one-use code for one free member. It works for 7 days (D52). |
| Device | One browser installation. It has a random device ID. |
| PIN, PIN grant | An optional group PIN. A device that entered it keeps a grant, so it does not ask again. |
| Expense | A cost that one or more members paid. A refund is an expense with a negative amount. |
| Linked refund | A refund saved from Refund on an expense. It names that expense in `refund_of` and gives back part or all of it (D39). |
| Payer | A member who paid for an expense. |
| Participant | A member who has a share of an expense. |
| Share | The part of an expense that one member owes. |
| Split method | The rule that makes shares: equal, exact, percent, weight, item. The editors offer three: Equal, Shares, and Exact (D50). |
| Shares | The editor's name for a weight split. Each member gets a number; 2 pays twice as much as 1. It also covers percents (D50). |
| Item split | A split by receipt lines. Each line goes to one or more members. |
| Open receipt | An item split with a line that has no member yet. It adds 0 to every balance until every line has one. |
| Preset | A saved split for a group. |
| Recurring bill | A schedule that posts expenses automatically. Each posted expense is a run. |
| Balance | What a member is owed (+) or owes (-) in the base currency. |
| Transfer | A suggested payment from the simplification. |
| Settlement | A recorded payment between two members. Can be partial. |
| Base currency | The one currency in which a group shows balances. |
| Rate | The exchange rate from an expense currency to the base currency. |
| Provisional rate | A rate taken from the device cache while offline. Sync replaces it with the final rate. |
| Active period | The dates between a member's join date and leave date, inclusive. |
| Event | An immutable record of one change. |
| Log | All events of a group, in the order of their server sequence number (`seq`). |
| Outbox | Events on a device that the server has not confirmed yet. |
| Rollback | A new event that restores an earlier state. The app calls it Undo. |
| Import batch | The events of one Splitwise or Settle Up import. They become visible together. |
| Device reader | The receipt reader that runs in the browser (D33). |
| Server reader | The optional receipt reader on the server: the hosted Claude API (D20, D35). Also called the server scan. |
| Draft | What a reader returns: lines, tax, tip, and total. The member reviews it before anything is saved. |
| Operator | The person who runs a Balance server. |

## 2. Feature IDs

| ID | Feature |
|---|---|
| F01 | Group link, no accounts |
| F02 | Debt simplification |
| F03 | Flexible splits (equal, exact, percent, weight, item) |
| F04 | Multi-currency with automatic rates |
| F05 | Recurring bills |
| F06 | Dynamic roster (join and leave dates) |
| F07 | Presets (default splits) |
| F08 | Activity log and rollback |
| F09 | Receipt and photo attachments |
| F10 | Offline and PWA |
| F11 | Payment deep links |
| F12 | Partial settlements |
| F13 | Export (CSV, PDF, JSON) and import (Splitwise, Settle Up) |
| F14 | Receipt scan |
| F15 | Category and spending summaries |
| F16 | Privacy and ad-free guarantee |

All 16 features are built. [01 Features](01-features.md) has a card for each, with acceptance criteria.

## 3. Architecture decisions

Each row says what was decided, why, and what follows from it. IDs are stable. They are not in date order.

### 3.1 Access and identity

| # | Decision | Why | What follows |
|---|---|---|---|
| D01 | The group link holds a 128-bit random token in the URL fragment. The server stores only its SHA-256 hash. | The link is the key. Accounts are optional and never needed to use a group (D52). A fragment stays out of server logs. | A leaked link gives full access. D03 and D26 limit the damage. |
| D02 | On first open, the person picks a member ("Who are you?"). The device keeps the choice. | No sign up. | The log records member and device. The member choice is a claim, not a proof. |
| D03 | A group can set a PIN. There is no read-only link. | Protection if a link leaks. | Every group route needs a PIN grant once a PIN is set. |
| D26 | A member can rotate the group link. The old token stops at once. | Recovery after a link leak. | Other devices paste the new link. |
| D34 | By default anyone can create a group in the app (`GROUP_CREATION=open`). An operator can set `GROUP_CREATION=operator`. | A private server should not let strangers fill it. | With `operator`, `POST /v1/groups` answers 403 `group_creation_closed`. The operator makes groups with `balance-admin groups create`. Restore from a file is closed too. D01 is unchanged. |
| D36 | An operator can offer one public demo group (`DEMO_GROUP=on`, off by default). The start page then shows "Try the demo". The group is replaced by a fresh copy of fixed sample data every `demo.resetHours` hours (6 by default) by the worker, or at once with `balance-admin demo reset`. | A visitor can try the app before making a group, also on a server where only the operator makes groups. A public group must not cost money, host files, or let one visitor lock out the others. | The demo token is stored in clear (only the demo group, D01 is unchanged for every other group). The demo group is outside the group cap and retention, has a smaller quota, and refuses uploads, the server reader, PIN and link changes, delete, imports, and payment details. Each reset is a new group; the old one is deleted with a tombstone, so devices that hold it see that it was reset. |

### 3.2 Events and sync

| # | Decision | Why | What follows |
|---|---|---|---|
| D04 | Each change is an immutable event. Current state is a fold of the log. | One model gives the activity log, rollback, and offline sync. | No server table holds expenses or members. Both sides fold the log in memory. |
| D05 | A rollback is a new event. No event is deleted. | History stays complete. | Only a group delete removes events. |
| D06 | The device makes event IDs (UUIDv7). Push is idempotent. The server assigns the sequence number. | Safe retry after a lost signal. | Sending an event twice stores it once. |
| D07 | Last writer wins for each entity, ordered by the server sequence number. The log keeps both versions. | Simple, and no silent data loss. | The app shows a conflict notice to the two devices involved. |
| D08 | Server-Sent Events for each group. The stream carries the head sequence number only. | Simple. Works through proxies. | Devices pull the events after a notice. |
| D17 | Split, balance, and simplification logic is one pure TypeScript package. Client and server share it. | Works offline. One implementation. | `packages/core` has no I/O, clock, or randomness. |
| D29 | An event author is a member or "system". | Recurring bills have no member author. | Only the worker may write "system" events. |

### 3.3 Money and currency

| # | Decision | Why | What follows |
|---|---|---|---|
| D09 | Money is integer minor units with an ISO 4217 code. No floating point. | Exact sums. | Rates are decimal strings, converted with integer maths. |
| D10 | Rounding uses the largest remainder method. Ties go to the lowest member ID. | Shares always sum to the total. No lost pennies. | Every allocation goes through one function, `allocate`. |
| D11 | Each expense keeps the original amount, currency, rate, and base amount. The rate locks on the expense date. A member can override it. | History does not change when rates change. | A later rate update never moves an old balance. |
| D12 | Rates come through a provider adapter. The default is Frankfurter (ECB daily rates). A manual rate is always possible. On a day with no published rate, the last earlier rate is used. | Free. No key. No tracking. | Only the worker calls the provider. A second provider is open (O5). |
| D13 | Offline, the device uses the last cached rate and marks it provisional. Sync replaces it. Sync never replaces a manual rate. | Travel use. | A notice says when a final rate changed balances. |
| D16 | Net balances first. Exact minimum transfers with subset dynamic programming up to 20 members. Greedy above that. | The exact problem is NP-hard, and groups are small. | Groups above 20 may see more transfers than the minimum. |
| D31 | A refund is an expense with a negative amount. One expense has no mixed signs. | A refund cancels the original expense exactly. | All payer lines and shares share the sign of the amount. |
| D39 | Money back for a saved expense is a new linked refund, made from Refund on that expense. It names the expense in `refund_of`. The expense itself never changes. The add and edit form has no Refund switch; a refund saved on its own before keeps its sign and stays editable. The refund reverses the shares and paid amounts in proportion, by `allocate()` on what each member still has to get back, in the currency and at the rate of the expense. A delete of an expense deletes its live refunds in the same step. | A way to cancel or reduce an expense without editing or deleting it, so the history stays clear. A full refund brings every balance back exactly. | Invariant I29: refunds of one expense give back at most its amount and at most each share; a refund is never refunded; the link names a live expense of the group with an amount above 0. A linked refund has no Edit: delete it and refund again. The CSV export names the original in a last column, "Refund of". 04 Algorithms 2.7. |

### 3.4 Roster and recurring bills

| # | Decision | Why | What follows |
|---|---|---|---|
| D14 | A member has active periods (join date, leave date). A member is never deleted. | History stays correct. | Leaving archives a member. Old balances stay. |
| D15 | For an expense on date D, the default participants are the members active on D. | Join and leave dates work by themselves. | A back-dated expense picks the roster of its date. |
| D18 | A server worker posts recurring bills as events from author "system". Daily, weekly, monthly, or yearly. Day 31 clamps to the month end. Missed runs catch up. Each run date derives from the start date. | Bills post with no device online. | A run posts once, even with two workers or a retry. |
| D28 | Each group has one time zone. All dates use it. | Join dates and bill dates need one calendar. | Event dates are plain `YYYY-MM-DD`. |
| D30 | A rollback of an import archives the imported members. It does not delete them. | D14 stays true. | Undo of an import keeps the member list complete. |

### 3.5 Receipts and attachments

| # | Decision | Why | What follows |
|---|---|---|---|
| D19 | The device resizes images to at most 1600 px and removes all metadata. Object storage keeps the files. A receipt picture joined from a scan may be taller: at most 1600 px on its shorter side, 12,000 px on its longer side and 10.24 MP in all (2026-12-17, owner: a scan keeps one picture). | Small uploads. No location leak. One picture per receipt. | The server refuses a file with metadata. An install older than the change fails to pull a group holding such a picture until it updates. |
| D21 | The member assigns each receipt line to one or more members. Any member can assign for any member. Tax, tip, and discounts follow the assigned lines. | Standard fair rule. One person can split a whole receipt. | A receipt with an unassigned line is an open receipt and adds 0. |
| D33 | The default reader runs on the device. PaddleOCR on ONNX Runtime Web reads the photo. The pure parsers in `packages/core` turn the text into the same draft as the server reader. English only. | Every server can scan, also with no GPU. The photo stays on the device. No cost for each scan. | The reader files come from the app's own origin. The content security policy allows `wasm-unsafe-eval`. A new language is one keyword table and its tests. |
| D20 | The server reader is optional and off by default. The member chooses it for each scan. The operator turns on the hosted Claude API of Anthropic (`SCAN_PROVIDER=anthropic`). The app says where the photos go before it sends them. | Better reading of long receipts, when the operator accepts the trade. On one long receipt of 56 lines, the device reader got 47 lines and the hosted model got all 56. | With the hosted choice the photos leave the server (O8). The member always reviews the draft before saving. |
| D35 | One reader on each side ships: PaddleOCR on the device, the Claude API on the server. There is no Tesseract reader on the device and no local vision runtime (Ollama on an operator GPU). When the device reader cannot run, there is no second reader: the scan says so and offers "by hand", and the server reader when it is on. Each side has one interface and one registry, so a reader can be added as a module. | On the test receipt Tesseract needed 23 money fixes against 2 for PaddleOCR. A poor reading is worse than none: it looks done and hides errors. A local runtime brings its own overlay, network, and budget, and needs a GPU to test. Fewer paths are easier to test and to extend. | The low-memory plan of PaddleOCR (1280 px, 3 money fixes) is the smallest allowed; 960 px gave 8 and is not used. Adding a reader: [Developer guide](../docs/guide/developer-guide.md), "Adding a receipt reader". The measurements are in `tests/eval/results`. |

### 3.6 Privacy, sharing, and data control

| # | Decision | Why | What follows |
|---|---|---|---|
| D22 | A member can store payment handles. The app builds a payment link with the amount. After the tap, it asks "Mark as paid?". | One tap. | The settlement amount stays editable. Balance never moves money. |
| D23 | Fixed category list plus custom categories. Charts are computed on the device. | Works offline. No server analytics. | The server never sees a summary. |
| D37 | Categories have one level of sub-categories. An expense keeps one category, which may be a sub-category ("Utilities › Electricity"), never several. A custom category is top-level or a sub-category of any top-level category, default or custom. A short fixed list of default sub-categories sits under Utilities and Transport; the defaults Internet and Fuel moved under them with their IDs kept. | People want both the whole ("Utilities") and the parts (water, electricity, council tax). One category per expense keeps every total and budget exact: nothing is counted twice. | A sub-category counts in its parent in summaries and budgets, and the summary can break the parent down. A budget on a parent covers its sub-categories. A category with sub-categories cannot become one (I27). Sub-categories count in the custom category limit. |
| D40 | The expense search runs on the device, over the group data it already holds. A word that reads as an amount or a date also matches as text. Amounts match by size, so refunds are found too. Dates are read day first, as the app shows them. | It works offline, and no search leaves the phone. A guess about what a word means must never hide an expense whose name holds it. | No search index and no server route: a few thousand expenses search in a few milliseconds. Month names and date words are English only, in one table. Two dates join into a range with to, until, till, a dash, or between and; since, after, until, and before make open ranges. A date with no year in a range takes the other end's year, else the most recent such day. Settlements are not on the list, so the search does not find them. |
| D41 | The expense form picks the category from the description, on the device. First the group's own earlier expenses with the same words, then a fixed list of words for the default categories and sub-categories. While no category is chosen by hand, the choice follows the description and shows a **Suggested** mark. A pick by hand ends it for that form. An edit never changes the stored category. | Most bills repeat, and the group's own habit is the best guess, custom categories included. A fixed word list covers a new group. A rule that can be read beats a model: it works offline, sends nothing, and is easy to test. | No suggestion is better than a wrong one: words that point to two categories give none. Nothing new is stored and no event changes. The rules and the word list are in [04 Algorithms](04-algorithms.md) section 12.6. |
| D24 | No account needed, no email, no analytics, no third-party scripts, no ads. An optional account exists only to lock a member (D52). | F16. | CI fails on a third-party origin or a tracking package. |
| D25 | Rate limits and a storage quota for each group, and caps for the whole server. | There are no accounts to ban. | Every route class has a budget. See [02 Architecture](02-architecture.md) section 12. |
| D27 | A member can delete the group and all its data, after typing its name. | People control their data. | Every device removes its copy when it learns of the delete. |
| D32 | CSV, the print summary, and the JSON copy are made on the device. The PDF is a print page (`/more/export/print`) that the browser saves as PDF. A JSON restore always makes a new group. Photos are not in the file. | No new dependency, no server export route, and the server stays the judge of every event. | Restore sends the history through the normal push path. |

### 3.7 Look and feel

| # | Decision | Why | What follows |
|---|---|---|---|
| D42 | One visual theme in a light and a dark set: warm neutral surfaces, one violet accent, red for "owes" and green for "is owed". Maple Mono shows amounts, numbers, labels, titles, and the navigation. Inter shows body text, buttons, and tab labels. The header and the tab bar float as pills. A pill is half its height round, a card is 20 px round (24 px on a wide screen), and a shape inside another shares its centre. | One calm look with clear money colours. A monospaced face keeps amounts in columns. Few shape rules keep screens consistent. | Both fonts are woff2 subsets from the app's own origin (SIL OFL 1.1), so `font-src 'self'` stays. Maple Mono ships upright only: emphasis is upright text in the accent colour (replaced by D48: italic 400 and 500 ship for emphasis). Scripts outside Latin use the system fonts. Every text colour passes 4.5:1 in both themes, and a unit test checks the pairs. The values are in `apps/web/src/styles/tokens.css`. |
| D43 | The group link shows as a pill that copies itself. The whole pill is one button with the link and a copy icon. A status line under it says "Link copied." | One tap does the common job. The member sees the link they share. | The pill names itself "Copy group link" for screen readers. When the clipboard refuses, a read-only field with the link selected replaces the pill. "Share link" stays where the device can share. |
| D44 | Add expense, Edit expense and Settle up open as full-screen sheets. The bottom navigation hides there. The main action is pinned in a footer at the bottom edge, with a one-line summary above it. | A form is one task. Hiding the tabs gives it the room, and the summary shows what Save does before the tap. | `SHEET_PATHS` in `AppShell.tsx` lists the sheet routes. Back in the app bar leaves a sheet. The summary is plain text, so screen readers read it before the button. |
| D45 | The Summaries tab shows spending by day as a calendar heat grid, Monday first. Five steps of the accent run from no spending to the busiest day. | It shows at a glance which days cost the most, such as on a trip. | Each day is a button whose name reads the date, the amount, and the count, so the grid needs no extra table. A line under the grid reads the chosen day. Each day number has its own ink colour that passes 4.5:1 on its cell. A long range shows its last 14 weeks. |
| D46 | Each member has a screen: their balance in the group, Pay when you owe them, the suggested transfers that involve them, and the expenses you share. Each shared expense shows what it moved between the two of you. | A member wants to know why they owe someone, not only how much. | An expense moves your share of what they paid, less their share of what you paid, in the group currency at the expense's own rate. A note says that transfers are worked out for the whole group, so they can differ. |
| D47 | A whole row is one tap target, with a chevron. A balance row opens the member screen, an expense row opens the expense, and a transfer card opens Settle up. Rows have no separate Pay or Edit buttons. | One big target is easier to hit than a small button inside a row. Every row behaves the same. | Pay moves to the payee's member screen (D46). Edit stays on the expense screen. |
| D48 | Amounts and labels use Maple Mono v7.9 from the upstream release in place of the Fontsource copy (D42). Seven features are frozen into the files: cv01 (plain @, &, $, % and Q), cv34, cv35, cv36 and cv38 (italic k, l and x without loops or curls, a double-storey italic g), cv61 (straight comma and semicolon tails), and ss06 (no joined italic letters). The italic ships again, 400 and 500, for emphasis: the accent word is italic in the accent colour. This replaces D42's "upright only". | The plain forms read better in amounts and codes. The owner chose the plainer italic letters. ss09, ss10 and ss11 are ligature sets: they cannot be frozen, and the subsets drop ligatures. The Altirix site uses the same files, so both look alike. The licence has no Reserved Font Name, so the changed files keep the name. | `subset.sh` fetches the pinned release zip, checks its SHA-256, freezes the features listed in `maple-features.txt` with pyftfeatfreeze, and subsets. The CSS family stays `Maple Mono`, so no token changes. The subsets keep no ligatures. Inter has no italic face, so its emphasis stays upright. |
| D49 | The sync pill shows only when the group is not synced: offline, syncing, changes waiting, or an error. When it shows, it has a text label. This replaces the owner's choice of 2026-12-07 to keep the "Synced" label. | Synced is the normal state, so it needs no pill. The header stays quiet until something needs attention. | The status region stays in the header. When synced it holds "Synced" for screen readers only, so a return to synced is still announced. |
| D50 | The split editors offer three methods: Equal, Shares, and Exact. This narrows the UI of F03. The data model keeps all five methods: the core, the event log, sync, the imports, and saved expenses still read percent, weight, and item. Shares is the weight method. | Shares covers both percent and weight: 60/40 is shares of 60 and 40, or 3 and 2. Fewer tabs make the choice quicker. | No stored event is migrated or rewritten. A saved percent split opens on Shares with the same numbers, and it saves as percent again unless a share or a member changes; then it saves as weight. Both use the largest remainder on the same ratios, so the shares in cents are the same. Item splits come only from a receipt: Scan receipt, or Enter the items by hand on the scan screen. A saved item split opens on its own Item tab, which shows only for that expense. Presets save Shares only; a saved percent preset opens as Shares in the same way. Recurring bills offer Equal, Shares, and Exact, and pro rata offers Equal and Shares. |
| D51 | The expense list groups each month by day, and the Activity feed uses the same day heads. A day head shows the date ("Tue 8 Dec") in the accent text colour and the day's total on the right, and the rows no longer repeat the date. When days with no expenses lie between two day heads, a dashed line with "···" marks the gap. | The date repeated on almost every row, which cut the payer name short. Day heads with totals are the usual shape of an expense list. The owner chose purple heads with the gap marker from an A/B on the design sheet (2026-12-13). | A day total covers every row of that day, also when "Show more" cuts the day. A gap shows only inside a month, since the month head already marks a new month, and not while a search or a filter runs, which skips days on purpose. The row's link name still reads the date. The marker is decorative and hidden from screen readers. Activity heads have no total, since the feed mixes expenses, payments, and edits; past yesterday they read "Sun 30 Nov", with the year when it is another year. The look is `.day-head` and `.day-gap` in `components.css`, and `DayGap` is one shared component. |
| D52 | A person can make an optional account, with no email and no password. It signs in with passkeys only. A recovery code is the fallback. A member linked to an account is locked: only that account changes its name, payment details, or rollbacks. The first linked member of a group is its admin. Once a group has an admin, a free member is claimed only with a one-use claim link from an admin. An admin cannot edit, claim, or unlink a claimed member. A lost account is reset by a vote of the other linked members, or after a wait. | Any link holder could change the payment details of another member (security review T2). A notice warned, but it could not stop the change. An account is the only proof of who a member is that a link holder cannot fake. | The server checks the lock on every push: 403 `account_required` for a push as a linked member from another device, and `MEMBER_LOCKED` for a change to a linked member. A reset needs a majority of the other linked members, at least 2, then 48 hours. With fewer than 2, it ends after 7 days. The owner can cancel in that time. A finished reset unlinks the member and clears its payment details. Every link, claim link, admin change, and reset is in the security log that every link holder sees. Accounts are off until the operator sets `PASSKEY_ORIGIN`. The pay screen also counts a rollback as a change of the details, and always shows when they last changed. A new device signs in two ways. It scans or types a pairing code from a signed-in device. Or it shows its own device code, which a signed-in device scans or types and approves after checking that the code is the same on both screens. Both codes have 8 characters (40 random bits): they work once, for 5 minutes, and the per-IP account limit caps tries. The new device keeps a separate secret to collect its session. |
| D53 | The header pill holds each screen's own bar: its back button, its title, and its action. Balances greets the member ("Hi, Ana"), says where they stand, and lists their own transfers in one card ("You pay" or "You get"), with up to two transfers between others under it and "Settle up ›" in its head. There is no Settle up button beside Add expense. A new group shows an invite card with the link; a square group shows "Nothing to settle". Negative amounts use the minus sign (U+2212). | The design canvas ("Balance redesign mockup", boards Main, BalancesOwed, BalancesSquare, Settled and NewGroup) is the owner's source for the look. The owner removed the Settle up button because the card already opens Settle up (2026-12-13). | The title moves out of the page into the header (`components/HeaderSlot.tsx`), so a screen that renders `PageHeader` needs no other change. The tab is called Summary. The member list has no avatars or bars. The Payments section, the open receipt notice, the latest line and big groups keep their old look until their boards are approved. |
| D54 | The expense form follows the redesign boards (AddExpense, AddExpenseShares, AddExpenseExact, AddExpensePayers, AddExpenseDate). The amount is a hero number with the currency pill under it. Date is its own row and opens a calendar sheet. Paid by is a card, also for one payer, with "Add a payer:" chips. Category is a row of chips with "More…" for the full sheet. The split sits inline in a card with four tabs on one row: Equal, Shares, Exact, and Items, with "Preset ▾" on its head and "Add a member:" chips. | The owner approved the boards (2026-12-14). One card per question keeps the form on one screen, and the Items tab lets any expense be split by item without a scan. | This widens D50: the Items tab shows on every expense, and the form no longer opens the split editor, which stays for recurring bills. Presets save Equal (one share each) and Shares. Delete moves into a sheet from the trash in the header of Edit expense, and the expense detail is a sheet path with no tab bar. |
| D55 | Rates read from the group currency first, "1 GBP = 1.085 USD", and a tap on the pair flips it. The choice is kept on the device (`balance:rate-direction`). | The owner chose it (2026-12-14): the group currency is the one everyone knows. | Stored rates do not change: they stay foreign to group currency. The own-rate field inverts the typed number with core `invertRate`. |
| D56 | Summary has the periods This month, This year, All, and Custom, and drills down from a year to a month, a week, and a day, with a breadcrumb in place of the period control. Budgets are monthly only and are set on the category pages under More, Categories: the whole group on the Categories page, a category on its own page. Summary shows them in By category. Every top-level category has a page. Deleted custom categories go to a Deleted list and can be restored. Category icons are line art, never emoji. | The owner approved the boards (2026-12-13 and 14). "Last month" is one tap away by drilling into the year. Budgets sit with the category they limit. | The old Budget section of Summary is gone. "Archive" is called "Delete" for categories; the event stays `category.archived`. |
| D57 | An account can also sign in with the operator's single sign-on provider (OpenID Connect), next to app passkeys. A signed-in account can link the provider, and then move to it only, which removes its app passkeys and recovery code. With `SSO_ONLY=true`, new accounts come only through the provider, and an older passkey account can only link it. | The owner asked to reuse the passkey of their own provider (Kanidm), and to let an operator allow its users only. | The API runs the code flow with PKCE S256, state, nonce, and a signature check of the ID token. A `__Host-` cookie ties the flow to the browser. Only the SHA-256 of the issuer and subject is stored: no email, no name. An SSO session ends after `SSO_SESSION_DAYS`. Settings live in their own file, `config/sso.env`. Recovery of a provider-only account is done at the provider. |
| D58 | Every text in the app is in Maple Mono: body text, rows, hints, buttons and tab labels too, not only amounts, labels and titles. Inter is gone. This narrows D42 and D48. | The owner chose it (2026-12-20): Inter read as a system font beside the mono titles. | One font token, `--font`, set on the body; the boards were redrawn with it. |
| D59 | Plain text is Maple Mono Light (300): body text, rows, hints and fields. Labels, names, titles and amounts keep 500 or 700. | The owner chose it (2026-12-20) from before/after pictures: a thinner plain text under the same letter shapes. | One weight token, `--weight-text`, used wherever text was 400; the Light face is subset like the others. |
| D60 | Members can comment on an expense. A comment is its own entity (`comment.added`, `comment.removed`), never edited, shown as chat bubbles under Photos on the expense, as a count on its row, and quoted in Activity. Only its writer adds or deletes it, and a deleted comment does not come back. The shared note of an expense stays. | The owner chose it for 0.8, and the bubbles over plain rows (2026-12-21). An entity of its own means a comment never conflicts with an edit of the expense. | Invariant I30. The payload names the writer and the time, because every event of a restored backup has one author. A backup restore can therefore show comments under any member's name, as it already can for expenses. |
| D61 | A device can turn on notifications for its member: new expenses and comments on them, payments, and reminders to pay. A member who is owed can remind the one who owes them, once a day. The worker sends them with Web Push. | The owner asked for them for 0.8. Web Push works in every current browser, and on iPhones once the app is on the Home Screen, with no app store and no Balance service in the middle. | The worker reads the log after each device's own position, so events and the append path do not change. It moves the position before it sends: a crash loses a message and never repeats one. An import notifies nobody. Several new entries make one message. Messages are encrypted for the device (RFC 8291). The server sends only to the push hosts of the known browsers. A new link or PIN removes every subscription; a device that still has access subscribes again when it opens the app. A linked member's reminder needs their account (D52). The key pair is made at first use. `PUSH_ENABLED=false` turns all of it off. |
| D62 | With `SSO_ONLY=true` the provider signs people in and out: Your account goes there by itself when signed out, and has no sign-out. Where passkeys sign in too, nothing changes. | The owner asked that SSO controls it (2026-12-25), as in Finance. | It goes once per tab until a sign-in works, so a failure cannot loop. The trip opens an existing account and never makes one (`existing_only`, result `no_account`), so an account made before SSO can still be linked. Sessions with no end get `SSO_SESSION_DAYS`. A link-only device keeps its sign-out: a passkey opened it, not the provider. |
| D63 | A group can turn on weekly reminders to pay, for everyone in it. The worker reminds each member who owes, in the morning of the group, on the devices that take reminders. A device gets at most one a day over all its groups. | The owner asked for automatic reminders, with at most one a day for a person (2026-12-25). Weekly keeps them from nagging. | The switch is `pay_reminders` in `group.updated`, so it needs no migration, works offline and shows in Activity. Apps on 0.8 cannot read it. It is a switch of the group and not of the member who is owed, because the worker has no account session to act for a linked member (D52), so the message names nobody as asking. |
| D64 | Where only the operator makes groups (`GROUP_CREATION=operator`), a new passkey account needs the link of a group on that server. The demo's link does not count. | A security test (2026-12-26) found that a stranger could still make accounts on a closed server. An account is only of use in a group. | The app sends the links of its groups only after the server asks for one. Accounts through the SSO provider need none: the provider decides who gets in. Apps before 0.9 cannot make an account on such a server until they update. |
| D65 | An item keeps two names: a readable one, shown first, and the one its receipt prints. Readable names come from the group's own list, then from word rules on the device, then, on a tap, from the server's LLM. | The owner asked for readable names with the receipt's kept, for the LLM to fill the gaps, and for a list the group can edit, with the names seen before that have none (2026-12-27). | A guess fills in only when every word is known. The LLM gets the names and nothing else, never by itself. `printed_name` and `item_name.set` are new, so apps before them cannot read a group that has them until they update. How well the LLM names items has not been measured. |

## 4. Stack

| Layer | Choice |
|---|---|
| Repository | pnpm workspace, TypeScript |
| `packages/core` | Pure domain logic: splits, balances, simplification, rates, roster, receipt parsing |
| `packages/schema` | Zod schemas for events and the API |
| `apps/web` | React, Vite, vite-plugin-pwa (Workbox), IndexedDB through a small own layer (Dexie until Dec 2026), PaddleOCR on ONNX Runtime Web |
| `apps/api` | Hono on Node.js, Drizzle ORM |
| `apps/worker` | Recurring bills, rate fetch, clean up, retention |
| Server reader | The Claude API. Optional. Other providers plug in through one interface (D35). |
| Database | PostgreSQL |
| Files | A folder (a volume in the compose stack), or S3-compatible object storage |
| Deploy | Docker Compose, each config in its own file. NixOS packaging lives in [Altirix/nix-packages](https://github.com/Altirix/nix-packages). |
| Test | Vitest, fast-check (property tests for money), Playwright |

## 5. Closed and open questions

| # | Question | Status | Decision |
|---|---|---|---|
| O1 | Licence | Closed | PolyForm Noncommercial 1.0.0, self-hostable |
| O2 | Funding without ads or paywalls | Closed | Donations. The device reader has no cost for each scan. A quota protects GPU time. The hosted reader costs the operator for each photo, and a photo budget limits it. |
| O3 | Inactive group retention | Closed | Delete after 24 months with no member activity, after a warning banner |
| O4 | End-to-end encryption | Closed | Not in v1. It would block server recurring bills and the server reader. |
| O5 | Second rate provider | Open | None chosen yet. Frankfurter is the only provider. |
| O6 | Frontend framework | Closed | React |
| O7 | Base currency change after group creation | Closed | Not in v1 |
| O8 | Receipt photos go to an external model provider | Closed | Only when the operator chooses the hosted reader and the member starts the scan. Off by default. The device reader stays the default (D20, D33). |
| O9 | Log snapshots for a fast first load of large groups | Closed | Add when a group passes 5,000 events |
| O10 | Local vision model and runtime | Closed | Not shipped (D35). A local provider can be added as a module behind the server provider interface. |
