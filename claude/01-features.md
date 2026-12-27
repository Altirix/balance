# 01 Features

> Part of the developer docs, which describe how Balance is built. Start with the [developer guide](../docs/guide/developer-guide.md). To use the app, read the [user guide](../docs/guide/README.md).

This file lists the 16 features of Balance. All 16 are built.
Each feature card gives the goal, the scope, the decisions it rests on ([00 Decisions](00-decisions.md)), and acceptance criteria.
The criteria say how to tell that a feature works.

| For | Read |
|---|---|
| How it is built | [02 Architecture](02-architecture.md), [03 Data model](03-data-model.md) |
| The maths | [04 Algorithms](04-algorithms.md) |
| What the screens do | [05 User flows](05-user-flows.md) |
| What is stored | [06 Privacy](06-privacy.md) |

## 1. Feature map

```mermaid
mindmap
  root((Balance))
    Access
      F01 Group link
      F10 Offline and PWA
    Money
      F02 Debt simplification
      F03 Flexible splits
      F12 Partial settlements
      F11 Payment deep links
    Household
      F05 Recurring bills
      F06 Dynamic roster
      F07 Presets
      F15 Category summaries
    Travel
      F04 Multi currency
      F09 Receipt attachments
      F14 Receipt scan
    Trust
      F08 Activity log and rollback
      F13 Export and import
      F16 Privacy guarantee
```

## 2. Summary

| ID | Feature | User value | Priority |
|---|---|---|---|
| F01 | Group link, no accounts | Join a group with one tap | Must |
| F02 | Debt simplification | Pay back with fewest transfers | Must |
| F03 | Flexible splits | Share any cost fairly | Must |
| F04 | Multi-currency with automatic rates | Spend abroad without manual math | Should |
| F05 | Recurring bills | Rent and utilities post themselves | Should |
| F06 | Dynamic roster | Members join and leave without errors | Should |
| F07 | Presets | Reuse a split like 40/60 | Could |
| F08 | Activity log and rollback | See every change and undo it | Must |
| F09 | Receipt and photo attachments | Keep proof with each expense | Could |
| F10 | Offline and PWA | Log expenses without signal | Must |
| F11 | Payment deep links | Pay in one tap | Should |
| F12 | Partial settlements | Pay off part of a balance | Must |
| F13 | Export and import | Take your data in or out | Should |
| F14 | Receipt scan | Assign receipt items with a tap | Could |
| F15 | Category and spending summaries | See where the money goes | Could |
| F16 | Privacy and ad-free guarantee | Trust the app with money data | Must |

## 3. Dependencies

Every feature needs F01 for access. The chart omits those edges.
The event log is the base of all features. It is not a feature itself.

```mermaid
flowchart TD
    EL["Event log"]
    F03["F03 Flexible splits"]
    F02["F02 Debt simplification"]
    F12["F12 Partial settlements"]
    F11["F11 Payment deep links"]
    F06["F06 Dynamic roster"]
    F07["F07 Presets"]
    F05["F05 Recurring bills"]
    F04["F04 Multi-currency"]
    F08["F08 Activity log and rollback"]
    F10["F10 Offline and PWA"]
    F09["F09 Attachments"]
    F14["F14 Receipt scan"]
    F13["F13 Export and import"]
    F15["F15 Summaries"]
    F01["F01 Group link"]
    F16["F16 Privacy guarantee"]

    EL --> F08
    EL --> F10
    EL --> F13
    F03 --> F02
    F02 --> F12
    F12 --> F11
    F03 --> F06
    F03 --> F07
    F06 --> F05
    F07 --> F05
    F03 --> F04
    F03 --> F09
    F10 --> F09
    F09 --> F14
    F03 --> F14
    F03 --> F15
    F04 --> F15
    F01 --> F16
```

## 4. Feature cards

### F01 Group link, no accounts

| Row | Content |
|---|---|
| Goal | Anyone with the group link can use the group. No account is needed. |
| User story | As a person, I open one link. I add expenses and check balances. |
| In scope | Group creation in the app, or by the operator only (D34). Group link. "Who are you?" member pick. Optional PIN. Link rotation. An optional public demo group (D36). |
| Out of scope (v1) | Read-only link. Account login. Email invites. |
| Decisions | D01, D02, D03, D25, D26, D34, D37 |
| Depends on | Event log |

| ID | Criterion |
|---|---|
| F01-A1 | A new group gives one group link with a 128-bit random token. |
| F01-A2 | The server stores only the hash of the token. |
| F01-A3 | A first-time device must select a member before it adds an expense. |
| F01-A4 | The device keeps the member selection after a page reload. |
| F01-A5 | A group with a PIN refuses access until the person enters the PIN. |
| F01-A6 | With `GROUP_CREATION=operator`, the app hides "Create group" and the server refuses a new group. |
| F01-A7 | With `DEMO_GROUP=on`, the landing screen shows "Try the demo", also on a closed or full server. It opens the public demo group through the normal join flow. Every screen of that group says it is public and when it resets. With `DEMO_GROUP=off` there is no entry and no demo route. |

### F02 Debt simplification

| Row | Content |
|---|---|
| Goal | Show the fewest transfers that clear all balances. |
| User story | As a member, I see who pays whom. I make few payments. |
| In scope | Net balances. Minimum transfers. Transfer list in the base currency. |
| Out of scope (v1) | Bank payment. Transfer between groups. |
| Decisions | D16, D17, D09 |
| Depends on | F03 |

| ID | Criterion |
|---|---|
| F02-A1 | The sum of all balances equals zero. |
| F02-A2 | Applying all transfers brings every balance to zero. |
| F02-A3 | For a group of 20 members or fewer, the transfer count is the exact minimum. |
| F02-A4 | For a group above 20 members, the app uses the greedy method. |
| F02-A5 | Client and server give the same transfers for the same events. |

### F03 Flexible splits

| Row | Content |
|---|---|
| Goal | Make fair shares for any kind of cost. |
| User story | As a member, I pick a split method. The app computes each share. |
| In scope | Split methods: equal, exact, percent, weight, item. The editor offers Equal, Shares (weight), and Exact; percent and item stay in the data model (D50). Manual item entry on the receipt screen. Rounding. |
| Out of scope (v1) | Photo item extraction (see F14). Tax rules by country. |
| Decisions | D09, D10, D17, D50 |
| Depends on | Event log |

```mermaid
flowchart LR
    A["Expense total"] --> B{"Split method"}
    B -->|equal| C["Total divided by participants"]
    B -->|exact| D["Member enters each amount"]
    B -->|percent| E["Saved percent, shown as shares"]
    B -->|"weight (Shares)"| F["Member enters shares for each"]
    B -->|item| G["Receipt: member assigns each item"]
    C --> H["Largest remainder rounding"]
    D --> I["Check: sum equals total"]
    E --> I
    F --> H
    G --> H
    I --> J["Shares"]
    H --> J
```

| ID | Criterion |
|---|---|
| F03-A1 | The shares of an expense always sum to the expense total. |
| F03-A2 | An equal split of 10.00 among 3 members gives 3.34, 3.33, 3.33. |
| F03-A3 | The app rejects an exact split when the amounts do not sum to the total. |
| F03-A4 | The app rejects a percent split when the percents do not sum to 100. The editor shows a saved percent split as Shares with the same ratios and the same shares (D50). |
| F03-A5 | An item split gives each member the sum of their items. |
| F03-A6 | All amounts use integer minor units. No floating point appears. |
| F03-A7 | A saved expense can be refunded in full or in part from its detail. The refund is a new entry linked to it; the expense itself does not change (D39). |
| F03-A8 | Refunds of one expense never give back more than its amount, or more than a member's share. A full refund brings every balance back. |

### F04 Multi-currency with automatic rates

| Row | Content |
|---|---|
| Goal | Let members pay in any currency. Balances stay in one base currency. |
| User story | As a traveller, I enter a cost in euros. The group sees it in pounds. |
| In scope | ISO 4217 codes. Daily rate. Manual rate override. Provisional offline rate. |
| Out of scope (v1) | Live market rates. Fees from banks. Change of base currency. |
| Decisions | D09, D11, D12, D13 |
| Depends on | F03 |

| ID | Criterion |
|---|---|
| F04-A1 | Each expense stores original amount, currency, rate, and base amount. |
| F04-A2 | The rate locks on the expense date. Later rate changes do not alter it. |
| F04-A3 | A member can override the rate by hand. |
| F04-A4 | Offline, the app uses the last cached rate and marks it provisional. |
| F04-A5 | After sync, the app replaces each provisional rate with the real rate. |

### F05 Recurring bills

| Row | Content |
|---|---|
| Goal | Post regular costs without a member entering them. |
| User story | As a flatmate, I set rent once. It posts every month. |
| In scope | Daily, weekly, monthly, yearly frequency. Preset use. Catch-up of missed runs. |
| Out of scope (v1) | Reminder email. Bill price change by index. |
| Decisions | D18, D14, D15 |
| Depends on | F06, F07 |

| ID | Criterion |
|---|---|
| F05-A1 | The worker posts each due expense as an event from author "system". |
| F05-A2 | A bill on day 31 posts on the last day of a shorter month. |
| F05-A3 | After worker downtime, the worker posts all missed runs. |
| F05-A4 | A recurring bill never posts the same run twice. |
| F05-A5 | The participants of a posted expense are the members active on its date. |

### F06 Dynamic roster

| Row | Content |
|---|---|
| Goal | Let members join and leave without breaking old balances. |
| User story | As a flatmate, I move out in May. March bills stay the same. |
| In scope | Active periods. Join date. Leave date. Default participants by date. |
| Out of scope (v1) | Member merge. Member delete. |
| Decisions | D14, D15 |
| Depends on | F03 |

```mermaid
gantt
    title Active periods
    dateFormat YYYY-MM-DD
    axisFormat %b
    section Ana
    Active :2026-01-01, 2026-12-31
    section Ben
    Active :2026-01-01, 2026-04-30
    section Chi
    Active :2026-03-01, 2026-12-31
```

| ID | Criterion |
|---|---|
| F06-A1 | A member has one or more active periods with a join date and a leave date. |
| F06-A2 | The app never deletes a member. |
| F06-A3 | The default participants of an expense are the members active on its date. |
| F06-A4 | A new member or a leave date does not change any past balance. |
| F06-A5 | A member can rejoin. The roster then holds a second active period. |

### F07 Presets

| Row | Content |
|---|---|
| Goal | Reuse a split in one tap. |
| User story | As a flatmate, I save "Rent 40/60". I apply it to each rent expense. |
| In scope | Create, edit, delete, and apply a preset. The editor saves Shares presets; saved percent presets still apply and open as Shares (D50). |
| Out of scope (v1) | Presets shared between groups. |
| Decisions | D10, D17 |
| Depends on | F03 |

| ID | Criterion |
|---|---|
| F07-A1 | A member can save a split as a named preset in a group. |
| F07-A2 | Applying a preset fills the split method and the ratios. |
| F07-A3 | Shares from a preset still sum to the expense total. |
| F07-A4 | A change to a preset does not alter expenses already saved. |
| F07-A5 | A recurring bill can use a preset. |

### F08 Activity log and rollback

| Row | Content |
|---|---|
| Goal | Show who changed what and when. Let members undo a change. |
| User story | As a member, I see a wrong edit. I restore the earlier version. |
| In scope | Event list with member, device, and time. Filter by expense. Rollback event. |
| Out of scope (v1) | Event deletion. Per-member permissions. Rollback of a whole day. |
| Decisions | D04, D05, D06, D07 |
| Depends on | Event log |

```mermaid
flowchart LR
    E1["Event 1: add expense 20.00"] --> E2["Event 2: edit to 25.00"]
    E2 --> E3["Event 3: rollback to Event 1"]
    E3 --> S["State: expense 20.00"]
```

| ID | Criterion |
|---|---|
| F08-A1 | Each event records the member, the device ID, the type, and the time. |
| F08-A2 | The log lists add, edit, and delete events for expenses. |
| F08-A3 | A rollback creates a new event. The app deletes no event. |
| F08-A4 | After a rollback, the balances equal the balances before the bad change. |
| F08-A5 | The log shows both versions after a conflict, with a notice. |
| F08-A6 | The log shows a recurring bill post as author "system". |

### F09 Receipt and photo attachments

| Row | Content |
|---|---|
| Goal | Attach photos to an expense as proof. |
| User story | As a member, I add a receipt photo. Others see it later. |
| In scope | Camera or file pick. Resize. EXIF removal. Storage quota. Showing a bill PDF that came in with a backup or an import (first page on the tile, its pages in the Photos sheet, Download PDF). |
| Out of scope (v1) | Video. Picking a PDF in the app. Photo editing. |
| Decisions | D19, D25 |
| Depends on | F03, F10 |

| ID | Criterion |
|---|---|
| F09-A1 | The client resizes each image to 1600 px WebP before upload. |
| F09-A2 | The client removes EXIF data before upload. |
| F09-A3 | A photo added offline uploads after the device reconnects. |
| F09-A4 | The server refuses an upload that exceeds the group storage quota. |
| F09-A5 | A member can open the photo from the expense. |
| F09-A6 | A PDF attachment shows its first page with a PDF tag, and the section reads "Photos · Files". The Photos sheet turns its pages ("Page 1 of 3") before the next photo, and offers Download PDF in place of Retake. pdf.js draws the pages with no scripting or forms. |

### F10 Offline and PWA

| Row | Content |
|---|---|
| Goal | Make the app work with no signal and install from the browser. |
| User story | As a traveller, I log an expense on a train. It syncs later. |
| In scope | Install to home screen. Local store. Event queue. Idempotent sync. Live update. |
| Out of scope (v1) | Native app. Background sync on every platform. |
| Decisions | D04, D06, D07, D08, D13 |
| Depends on | Event log |

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server
    C->>C: Make event with UUIDv7 ID
    C->>S: Push events when online
    S->>S: Skip known IDs, assign sequence number
    S-->>C: Acknowledge with sequence numbers
    S-->>C: Live update by SSE
```

| ID | Criterion |
|---|---|
| F10-A1 | A browser offers install to the home screen. |
| F10-A2 | The app opens and shows the last known state with no network. |
| F10-A3 | A member can add an expense offline. The app queues the event. |
| F10-A4 | Pushing the same event twice creates one event on the server. |
| F10-A5 | Other devices see a new event by live update without a reload. |
| F10-A6 | After sync, the server assigns each event a sequence number. |

### F11 Payment deep links

| Row | Content |
|---|---|
| Goal | Let a member pay a transfer in one tap. |
| User story | As a member, I tap "Pay" and my payment app opens with the amount. |
| In scope | Handles for Monzo.me, Revolut, PayPal.me, Venmo. Copy buttons for bank details and IBAN. |
| Out of scope (v1) | Payment processing in the app. Payment status check. |
| Decisions | D22 |
| Depends on | F12 |

| ID | Criterion |
|---|---|
| F11-A1 | A member can store a handle for each supported provider. |
| F11-A2 | The app builds a link that holds the transfer amount. |
| F11-A3 | A copy button copies the IBAN or the bank details. |
| F11-A4 | After the tap, the app asks "Mark as paid?". |
| F11-A5 | The settlement amount stays editable before the member saves it. |

### F12 Partial settlements

| Row | Content |
|---|---|
| Goal | Record a payment that is smaller than the debt. |
| User story | As a member, I pay 30 of 50. The balance shows 20 left. |
| In scope | Settlement between two members. Any amount up to or above the debt. |
| Out of scope (v1) | Bank check. Payment reminders. |
| Decisions | D09, D16 |
| Depends on | F02 |

| ID | Criterion |
|---|---|
| F12-A1 | A member can record a settlement of any positive amount. |
| F12-A2 | A settlement lowers the payer debt and the payee credit by the same amount. |
| F12-A3 | After a partial settlement, the app recomputes the transfers. |
| F12-A4 | A settlement appears in the activity log. |

### F13 Export and import

| Row | Content |
|---|---|
| Goal | Let a group take its data out and bring data in. |
| User story | As a member, I click once to get a CSV. I import my Splitwise or Settle Up history. |
| In scope | CSV, PDF, and JSON export. A backup ZIP with the photos. Splitwise and Settle Up CSV import. Import preview. |
| Out of scope (v1) | Importers for other apps. Scheduled export. |
| Decisions | D04, D09 |
| Depends on | Event log |

| ID | Criterion |
|---|---|
| F13-A1 | One click gives a CSV file of all expenses and settlements. Balances and budgets have their own CSV files. |
| F13-A2 | One click gives a PDF with expenses, balances, transfers, and budgets. |
| F13-A3 | A JSON export contains the full event log. |
| F13-A4 | A Splitwise CSV import shows a preview before it saves. |
| F13-A5 | After import, the balances equal the balances in the Splitwise file. |
| F13-A6 | A backup ZIP holds the JSON export and the file of every photo that the group shows. A restore from it uploads the photos again. |

### F14 Receipt scan

| Row | Content |
|---|---|
| Goal | Turn a receipt photo into items. Assign each item to members. |
| User story | As a diner, I scan the receipt. I tap one or more names, then tap items. Any member can assign items for any member. |
| In scope | Device reader (D33). Optional server reader (D20): the hosted Claude API, with one interface for other providers (D35). Guided camera. One or several photos of one receipt. A receipt PDF or a long app screenshot, read on the device. Compare of two readings. Review step. Tap-to-assign. Kept receipt pictures with line positions. Scan quota and queue. |
| Out of scope (v1) | Scan history for model training. Scan with no review. Languages other than English. |
| Decisions | D19, D20, D21, D33 |
| Depends on | F03, F09 |

```mermaid
flowchart LR
    A["Photos"] --> B{"Reader"}
    B -->|"default"| C["Device reader"]
    B -->|"member chooses, when on"| D["Server reader"]
    C --> E["Draft: items, tax, tip, total"]
    D --> E
    E --> F["Member reviews, or compares two readings"]
    F --> G["Saved as an item split"]
    G --> H["Members assign items by tap"]
```

| ID | Criterion |
|---|---|
| F14-A1 | The device reader keeps the photos on the device. With a local server reader, the photos stay on the operator's network. With the hosted reader, they go to Anthropic, and the app says so before it sends them. The member needs no API key. |
| F14-A2 | Both readers return the same draft shape: items, tax, tip, and total. |
| F14-A3 | The member can edit every value before saving. |
| F14-A4 | Tax and tip split in proportion to the assigned items. The service charge does too, unless the receipt says otherwise (F14-A15). |
| F14-A5 | The saved shares sum to the receipt total once every item has a member. |
| F14-A6 | A failed scan leaves the member able to enter items by hand. |
| F14-A7 | Any member can assign items to any member. A receipt with an item that has no member is an open receipt and adds 0 to balances. |
| F14-A8 | "Scan receipt" always shows, because the device reader needs no server. When the operator set no server reader, the server choice is hidden. |
| F14-A9 | The app shows progress during a scan. A server scan is a job that the app polls, so slow inference holds no request open. |
| F14-A10 | A scan quota and a queue limit protect the server reader. Over the limit, the app shows a clear refusal. |
| F14-A11 | The member can compare a device reading and a server reading line by line, and take either side. Photos go to the server only after a tap. |
| F14-A12 | The expense can keep the processed receipt picture, cut at the totals, and the position of each line. Every member can see where a line was read. |
| F14-A13 | The member can pick a receipt PDF. A page with text is read from that text, with no OCR, and Scanned receipt says so. A page that is only a picture is read like a photo. The PDF never leaves the device. Too big, too many pages, locked, damaged and empty files each get a plain message. |
| F14-A14 | A long screenshot of a shop app's receipt is cut into parts at blank rows and read in order. A camera photo is never cut this way. |
| F14-A15 | Each receipt can say how each charge is split: by item value (the default), equally between everyone with an item, or one person pays it all. A receipt can have several named fees, each with its own split. The choice is the "Split it" row of the charge's sheet, on Scanned receipt and in Assign items. It is kept when the expense is edited. |
| F14-A16 | A receipt with more than 12 items has a search, on Scanned receipt and in Assign items. It goes to the item in the list and on the receipt picture, and leaves the list whole. It matches shorthand (CHKN BRST for chicken breast), and a misread name when nothing else matches. The expense search matches receipt lines the same way, except words in quotes, and the expense opens at the line. |
| F14-A17 | An item's name can be copied with one tap, from its sheet and from the opened item on the saved expense, to look the item up. |
| F14-A18 | A shorthand item name gets a readable one, with the receipt's name kept small under it (D65). It comes from the group's own list, else from word rules on the device, and only when every word is known. A name that is not worked out shows as printed. A person can change it, and clearing it brings the receipt's name back. |
| F14-A19 | The group has a list of item names under More. A name that a person types over a receipt's, or that the LLM gives, joins it once the expense is saved. A member can add, change and delete its names. |
| F14-A20 | Where the server scan is on, Scanned receipt offers to name what is left with the LLM. It sends only those names, and only on a tap. A name the LLM does not know stays as printed. |
| F14-A21 | Item names also lists the shorthand of saved receipts that nobody has named yet, newest first, each with its last expense. A tap opens it to be named. Where the server scan is on, a tap asks the LLM to suggest names for them, there or while adding one. A suggestion counts only once a member saves it. |

### F15 Category and spending summaries

| Row | Content |
|---|---|
| Goal | Show where the group money goes. |
| User story | As a flatmate, I see food versus utilities for this month. |
| In scope | Fixed and custom categories, with one level of sub-categories. Charts by category, with a breakdown by sub-category. Monthly budget. Search of the expense list (D40). |
| Out of scope (v1) | Server analytics. Forecasts. Budget per member. |
| Decisions | D23, D37, D41, D09, D40, D45 |
| Depends on | F03 |

| ID | Criterion |
|---|---|
| F15-A1 | Each expense has one category. The default list includes food, accommodation, utilities. |
| F15-A2 | A member can add a custom category. |
| F15-A3 | A chart shows spend by category for a chosen month. |
| F15-A4 | A member can set a monthly budget. The chart shows spend against it. |
| F15-A5 | The charts compute on the client and work offline. |
| F15-A6 | A category can have sub-categories, one level deep: for example Utilities with Water, Electricity, Gas, Internet, Council tax, and Phone. An expense still has one category, which may be a sub-category. A member can add a custom sub-category under any top-level category. |
| F15-A7 | A sub-category counts in its parent. The summary shows the parent's total and can open it to show each sub-category and the rest filed under the parent itself. A budget on a parent covers its sub-categories. |
| F15-A8 | The expense form and the receipt review pick a likely category, sub-category included, from the description, marked **Suggested**, until the member picks one by hand. The group's own earlier expenses come first, then a fixed word list. An edit keeps the stored category. |
| F15-A9 | The Expenses tab has one search box. Every word must match. A word finds the name, note, receipt items, category and its parent, people, and currency. Amounts, amount ranges, and dates match too. It shows the count and total of the matches, works offline, and combines with the filters. |
| F15-A10 | The summary shows spending by day as a calendar heat grid. Each day reads its date, amount, and number of expenses as text. |
| F15-A11 | The summary periods are This month, This year, All, and Custom (a From and a To date). A year opens a month, a month opens a week, and a week opens a day with its expenses. A breadcrumb names the open period, and "See in Expenses" shows the same expenses on the Expenses tab. |
| F15-A12 | Each category has its own page with its spending this month, its monthly budget, and its sub-categories. The group budget and every category budget are set there. A deleted custom category stays on past expenses and can be restored. |
| F15-A13 | The expense search also reads typed filters: `@`, `paid:`, `with:`, `in:`, `owes:`, `after:`, `before:`, `>`, `OR`, and `-`. A Date sheet picks a range, a day, or everything after or before a day. |

### F16 Privacy and ad-free guarantee

| Row | Content |
|---|---|
| Goal | State and enforce: no tracking, no spam, no paywall on daily entries. |
| User story | As a member, I trust the app with my money data. |
| In scope | No accounts. No email. No analytics. No third-party scripts. No ads. Free daily entry. |
| Out of scope (v1) | End-to-end encryption (closed decision O4: not in v1). |
| Decisions | D24, D25, D01 |
| Depends on | F01 |

| ID | Criterion |
|---|---|
| F16-A1 | The app asks for no email address anywhere. |
| F16-A2 | The app loads no third-party script. |
| F16-A3 | The app sends no analytics data. |
| F16-A4 | A member can add expenses and check balances at no cost. |
| F16-A5 | The CI build fails when a third-party script appears in the web bundle. |
| F16-A6 | The privacy statement in [06-privacy.md](06-privacy.md) matches the shipped behaviour. |
