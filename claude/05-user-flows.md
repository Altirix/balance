# 05 User flows and wireframes

> Part of the developer docs: what each screen does, flow by flow. To learn how to use the app, read the [user guide](../docs/guide/README.md).

This document follows [00-decisions.md](00-decisions.md). Feature IDs, decision IDs, and terms come from that file.

## 1. Personas

| Persona | Situation | Main needs | Features used most |
|---|---|---|---|
| Housemates | 4 people in a flat. Rent and bills repeat each month. People move in and out. | Bills post by themselves. Fair shares when the roster changes. Clear monthly view. | F05, F06, F07, F02, F15 |
| Travel group | 6 friends on a trip. Many currencies. Weak signal. | Fast entry offline. Foreign currency. Split a restaurant receipt by item. | F10, F04, F03 (item), F14, F09 |
| Couple | 2 people. Shared costs with uneven shares. | Zero setup. Uneven shares, such as 60/40. Partial payments. Privacy. | F03, F07, F12, F16, F13 |

## 2. Screen map

```mermaid
flowchart TD
  L["Landing"] -->|"Create group"| C["Create group"]
  L -->|"Open group link"| W["Who are you"]
  C --> H["Group home and balances"]
  W --> H
  H --> A["Add expense"]
  A --> SE["Split card: Equal, Shares, Exact, Items"]
  SE -->|"Open items"| IC["Assign items"]
  A -->|"Scan receipt"| SR["Scanned receipt"]
  SR -->|"Use these items"| A
  A -->|"Preset ▾"| P["Presets"]
  H --> ED["Expense detail"]
  ED -->|"Edit expense"| A
  ED -->|"Refund"| RF["Refund step"]
  ED -->|"History"| AL["Activity log"]
  H --> SU["Settle up"]
  H --> AL
  H --> SM["Summary"]
  H --> MO["More"]
  MO --> CA["Categories and budgets"]
  MO --> MB["Members"]
  MO --> P
  MO --> R["Recurring bills"]
  MO --> EI["Export and import"]
  MO --> ST["Settings and privacy"]
  ST -->|"Change identity"| W
  EI -->|"Import done"| H
  AL --> ED
```

The bottom navigation has five tabs: Balances, Expenses, Activity, Summary, More. A device that already has a selected member skips "Who are you".

Add expense, Edit expense, the expense detail and Settle up open as full-screen sheets (D44). They have no bottom navigation. The main action sits in a footer at the bottom edge, with one line above it. Add and Edit say the total and the split, for example "€38.00 · split 4 ways · €9.50 each". Settle up says "Records the payment for everyone in the group." The app bar's Back closes the sheet.

Each screen's look comes from its board on the design canvas. `docs/design/screens.json` pairs every route with its boards, and `docs/design/boards/` holds their pictures ([docs/design/design-map.md](../docs/design/design-map.md)). The wireframes in this document are the first sketches of the flows; where a wireframe and a board differ, the board wins.

## 3. Flows

### a. Create group and share link (F01)

```mermaid
flowchart LR
  A["Landing"] -->|"Tap 1: Create group"| B["Form: group name, your name, base currency"]
  B -->|"Tap 2: Create"| C["Group home and share sheet"]
  C -->|"Tap 3: Add expense"| D["Add expense form"]
  D -->|"Tap 4: Save"| E["First expense saved"]
  C -.->|"Optional tap: Share link"| F["Native share sheet"]
```

The form pre-fills the base currency from the device locale. You enter your name once, so "Who are you" is skipped. Add other members later, or on the form with "Add a member" (Enter adds the next row).

When the operator has closed group creation (`GROUP_CREATION=operator`, D34), the app reads it from `GET /v1/instance`.

| Part | Behaviour |
|---|---|
| Landing screen | Hides "Create group" and "Restore from a file". Says: "New groups are created by the person who runs this server. Ask them for a link." |
| Create screen | Shows the same sentence in place of the form. |
| A device that does not know the mode yet | Shows the form. On 403 `group_creation_closed` it shows the same sentence. It does not store what the person typed. |
| Joining | The operator makes the group in a terminal and sends the join link. The person opens it and picks their name as in any join. |
| Restore from a file | Makes a new group, so it is closed too. The operator can open creation for the time of a restore. |

When the operator offers the public demo group (`DEMO_GROUP=on`, D36), `GET /v1/instance` says `demo: true`.

| Part | Behaviour |
|---|---|
| Landing screen | Shows "Try the demo" with the line "A public sample group. Anyone can see and change it." On a closed server too. |
| Tap "Try the demo" | The app asks `GET /v1/demo` for the link, then opens it like any group link: "Who are you?", then the group. |
| In the group | A notice on every screen: "This is a public demo. Anyone can see and change it. It resets every 6 hours. Next reset: DATE TIME." |
| Not offered | Photos, kept receipt pictures, the server reader, PIN, new link, delete, the Splitwise import, and payment details. Each place says why in one line. |
| After a reset | The next sync hears that the old group is gone. The device removes it, also unsent changes, and says "The demo was reset". "Try the demo" opens the fresh copy. |

| Measure | Target |
|---|---|
| Taps to first saved expense | 4 (5 with Share link) |
| Time to first saved expense | Under 30 seconds |
| Fields typed | Group name, your name, amount, description |

| # | Element | Purpose |
|---|---|---|
| 1 | Sync pill | Shows connection state (section 5). |
| 2 | Your balance | Shows what you owe or are owed. |
| 3 | Share link | Opens the share sheet with the group link. |
| 4 | Balance rows | Show each member balance with a bar. The whole row opens the member screen. |
| 5 | Suggested transfers | Show the fewest payments (F02). Tap to open Settle up. |
| 6 | Settle up | Opens the Settle up screen. |
| 7 | Add expense button | Opens the Add expense form. |
| 8 | Bottom navigation | Same five tabs on every screen except the sheets. |

### b. Join by link, select member or add yourself (F01, D02)

```mermaid
flowchart TD
  A["Open group link"] --> B{"Device has a saved member?"}
  B -->|"Yes"| H["Group home"]
  B -->|"No"| W["Who are you"]
  W --> C{"Name in the list?"}
  C -->|"Yes"| D["Tap your name"]
  C -->|"No"| E["Tap Add me, type name"]
  D --> F["Device saves choice"]
  E --> F
  F --> H
```

The device keeps the choice. The activity log records member and device for each event.

| # | Element | Purpose |
|---|---|---|
| 1 | Group name | Confirms the right group. |
| 2 | Heading and hint | Explains that the device remembers the choice. |
| 3 | Member buttons | One tap selects you. Shows the join date. |
| 4 | Add me | Creates a new member with a join date of today. |
| 5 | Privacy note | States there is no account and no email (F16). |

### c. Add expense with each split method and a preset (F03, F07)

```mermaid
flowchart TD
  A["Add expense: amount, description, date, paid by, category"] --> B{"Preset ▾?"}
  B -->|"Yes"| C["Preset fills the split card"]
  B -->|"No"| D["Default: equal among members active on the date"]
  C --> F["Split card"]
  D --> F
  F --> G{"Tab"}
  G --> G1["Equal"]
  G --> G2["Shares"]
  G --> G3["Exact"]
  G --> G5["Items"]
  G1 --> H{"Total matches?"}
  G2 --> H
  G3 --> H
  G5 -->|"Open items"| I["Assign items"]
  I --> H
  H -->|"Yes"| J["Save expense"]
  H -->|"No"| F
```

The split card on the form has four tabs on one full-width row: Equal, Shares, Exact, and Items (D50, D54). Each has one input and one check. Rounding uses the largest remainder method (D10).

| Tab | Member input | Check |
|---|---|---|
| Equal | Remove or add members; each row shows its amount | At least one member in the split |
| Shares | − and + or a number for each member (for example 2 nights, 3 nights, or 60 and 40); each row shows its percent | At least one share above 0 |
| Exact | Amount for each member | Amounts sum to the total: "€35.00 of €38.00", "€3.00 left" |
| Items | Tap members on each item in Assign items | Every item has a member |

Shares is the weight method. A saved percent split, from an import or an older version, opens on Shares. Its percents become the numbers ("50", "33.33"). It saves as percent again, with the same shares, unless a number or a member changes. The Items tab is on every expense: "Add item" or "Scan the receipt", and "Open items" opens Assign items over the form, where the items are typed in and given to people, and "Tax, tip or charge" adds tax, a tip, a service charge or a discount. Presets save Equal (one share each) and Shares. Recurring bills offer Equal, Shares, and Exact in the split editor.

| # | Element | Purpose |
|---|---|---|
| 1 | Amount | Large hero number. Numeric keypad. |
| 2 | Currency | A small pill under the amount. Opens the currency list (flow d). |
| 3 | Description | Short text. |
| 4 | Date and Paid by | Default: today and you. Date is its own row, "14 Dec"; a tap opens a calendar sheet with "Today" and "Yesterday" quick picks, and days before 2000 are off. An expense dated after today is upcoming and counts from its date. "Paid by" is a card, "Paid by · 1 person". Each payer is a row with the name and amount ("Marta €38.00 ▾"); with one payer, a tap on the row picks another member. Under the rows, "Add a payer:" lists the other members as chips; a tap adds them as a payer. In a big group, "All N members…" opens a sheet with a search. A payer who left the group before the date reads "Left 4 Dec" in red. With two or more payers each has an x ("Remove Ana as payer") and an amount. The total starts shared equally between the payers, with the app's rounding for equal parts, and shares again when a payer is added or removed or the total changes. Typing an amount pins that payer to it; the payers who are not pinned share what is left, live. Clearing an amount unpins it. A pinned field looks like the others. The card head says the progress, "£40.00 of £60.00", and a line under it says what is to go or too much; Save waits until it adds up. With nobody pinned the payers are saved as equal parts, otherwise as the amounts shown. A saved expense with equal parts opens unpinned; any other opens with every amount pinned. Removing down to one gives the single payer row back. The scan's form step uses the same field. The form has no Refund switch: money back starts from Refund on the saved expense (D39). A refund saved on its own before opens with one plain line, "Refund: the amount counts as money back.", and keeps its sign. An expense with linked refunds opens with a notice, for example "£20.00 of this expense was refunded. The amount, currency and each share must still cover it." |
| 5 | Category | A row of the Details card, with the chosen category's tile and name. A tap opens the category sheet: three Suggested chips (the chosen one, then recent ones), a search, and one list of every category. A search with no match offers "Create …", which opens the New category page over the form and keeps the draft. Each sub-category is indented under its parent, and a tick marks the chosen one. One tap on a category or a sub-category picks it and closes the sheet. Escape or the close button keeps the choice. A search that matches a sub-category shows its parent too. An archived category shows only on a record that has it. While the app picks the category from the description (D41), a **Suggested** mark sits beside the label. Any pick in the sheet ends the suggestion, also a pick of the suggested category. Closing the sheet without a pick does not. Feeds summaries (F15). |
| 6 | Preset ▾ | On the head of the split card. A menu of presets, each with a line such as "Shares · 2 : 1 : 1", and "+ Save this split as a preset…". One tap fills the split (F07). |
| 7 | Split card | The tabs, one row per member in the split with an x, and "Add a member:" chips for the rest ("+ Everyone"; "All N members…" in a big group). |
| 8 | Receipt actions | "Scan" in the header, and Photos (F09). |
| 9 | Save | In the footer, under the line "€38.00 · split 4 ways · €9.50 each". Saves the expense as an event. |

Edit expense has a trash in its header. It opens a delete sheet with the expense, "Balances change for …", the refunds that go with it, and "You can undo this from Activity."; "Yes, delete it" or close.

The expense detail ends with its photos and then the actions on the whole expense. Photos: a row of thumbnails, and last in the row a greyed tile with a "+" ("Add photo") that adds one. The tile is off at the limit, with a note; the demo group shows why it takes no photos in its place. Each thumbnail has an x ("Remove photo 2") that asks first; the activity log can bring a removed photo back. Under a rule come "Edit expense", "Refund", and Delete. Delete opens the same delete sheet as Edit expense. The expense form shows the same photo row.

Refund (D39, 04 Algorithms 2.7). Money came back for a saved expense: a return, a voucher, a cancelled booking. The expense is never edited or deleted for it.

| # | Step or state | Detail |
|---|---|---|
| 1 | "Refund" in the expense actions | Shown while something is left to refund, on an expense above 0 that is not a refund and not an open receipt. |
| 2 | Refund step | One line of context, "Dinner, £60.00. £40.00 can be refunded.", then "Amount refunded" (all that is left by default; lower it for a partial refund; never more than what is left), "Date" (today), "Note" (optional). "Money back to" lists the payers in proportion, for example "Ana £12.00", "Ben £8.00". "Change who got it" opens the Paid by field with its rules; "Back to the payers" returns to the default. "Save refund" adds the refund and opens the expense again. |
| 3 | The expense | A small text tag beside the amount, "Partly refunded" or "Refunded", and a line "Partly refunded: £20.00 of £60.00" or "Refunded". A list "Refunds" shows each linked refund (date, amount, note); each opens the refund. |
| 4 | The expense list | The row of the expense has the same text tag. A refund row has the tag "Refund" and a minus amount. |
| 5 | The refund | Its detail shows "Refund of Dinner", a link back. It has no Edit: "To change a refund, delete it and refund again." Delete works as for any expense and gives its amount back to refund. |
| 6 | Delete of an expense with refunds | The confirm step says "Its 2 refunds are deleted too." Yes deletes the refunds and the expense together. |
| 7 | Activity log | "Ana recorded a refund of Dinner". |

The split editor below is now used by recurring bills. The expense form uses the split card above.

| # | Element | Purpose |
|---|---|---|
| 1 | Total and payer | Context for the split. |
| 2 | Method tabs | Equal, Shares, Exact (D50). |
| 3 | Share field | Input for the active method. |
| 4 | Computed share | Shows the share in GBP. |
| 5 | Total check | One line, "£48.00 of £48.00 split", or "£46.00 of £48.00 split. £2.00 to go." ("too much" when over). Blocks Apply until the total is right. |
| 6 | Save as preset | Stores this split as a preset. |
| 7 | Active members note | Only members active on the date show (D15). |
| 8 | Apply split | Returns to the expense form. |

### d. Add expense in a foreign currency (F04)

```mermaid
sequenceDiagram
  actor M as Member
  participant App
  participant Rates as Rate cache and provider
  M->>App: Enter 40.00, choose EUR
  alt Online
    App->>Rates: Rate for expense date
    Rates-->>App: EUR to GBP 0.8550
    App-->>M: "€40.00 = £34.20"
  else Offline
    App->>Rates: Last cached rate
    Rates-->>App: EUR to GBP 0.8520
    App-->>M: "€40.00 = £34.08 (provisional)"
  end
  M->>App: Save (or tap the rate to override)
  Note over App,Rates: After sync the server rate 0.8550 replaces the provisional rate. The expense shows £34.20.
```

The rate locks on the expense date (D11). A provisional rate shows a clock icon and the word "Provisional" (D13). The rate card reads from the group currency first, "1 GBP = 1.1696 EUR". A tap on the pair (⇆) shows it the other way round. The device remembers the choice. Stored rates stay foreign to group currency (D55).

### e. Offline add and later sync (F10)

```mermaid
flowchart LR
  A["Synced"] -->|"Signal lost"| B["Offline"]
  B -->|"Member saves expense"| C["Offline, 1 change waiting"]
  C -->|"Signal returns"| D["Syncing"]
  D -->|"Server confirms"| A
  D -->|"Newer change found"| E["Conflict notice"]
  E -->|"Member taps OK"| A
  D -->|"Push fails"| C
```

The member keeps full use of the app offline. Retry is safe because events have unique IDs (D06). Section 5 lists the indicator states.

### f. Settle up (F02, F11, F12)

```mermaid
sequenceDiagram
  actor B as Ben
  participant App
  participant Pay as Payment app
  B->>App: Open Settle up
  App-->>B: "Ben pays Ana £30.00"
  B->>App: Tap PayPal
  App->>Pay: Open link with amount £30.00
  B->>Pay: Pay, then return
  App-->>B: "Mark as paid?"
  B->>App: Edit amount to £20.00, tap Yes
  App-->>B: Settlement £20.00 saved. Transfer left: £10.00
```

Ben can change the amount at any time before he taps Yes. A partial settlement keeps the rest as a smaller transfer.

The app has three screens for this flow. The table shows which does what.

| Screen | Route | When | What it does |
|---|---|---|---|
| Settle up | `/group/settle` | "Settle up ›" in the head of the Your transfers card, or tap a transfer | One transfer ("Marta pays Tiago", "1 of 3"), the amount as a hero number, "After this payment", and "Mark as paid". No payment app. |
| Pay | `/group/pay` | "Pay" button on the member screen | Payment app links with the amount, copy buttons, then "Mark as paid?". |
| Member | `/group/member/:memberId` | A link to the member | The member's balance in the group, "Pay Ana £25.00" when you pay them, the transfers that involve them, and the expenses you share (D46). |

Each row and card is one tap target with a chevron, with no separate Pay or Edit buttons (D47). The "Pay" button is on the payee's member screen. It shows when this member pays them in a suggested transfer and they have saved payment details. Members save them under More, Members, the member, Payment details. On the Pay screen the amount to send is editable, and the links follow it. The prompt "Mark as paid?" opens when the member returns after tapping a link. It also opens when the member taps "Mark as paid". Its amount is editable. A partial payment keeps the rest as a smaller transfer. Foreign currency and the over-payment check use the same rules as Settle up.

The member screen lists each expense that moved money between you and the member. Its amount is what the expense moved: your share of what they paid, less their share of what you paid. A note says that transfers are worked out for the whole group, so they can differ.

Payment details move real money, and any member can edit them. Two rules protect the payer (security review T2).

| Where | Rule |
|---|---|
| Pay screen | A notice sits above the payment options when the last change of the payee's details was made by another member, or is less than 30 days old: "Payment details changed by NAME on DATE. Check them with PAYEE before you pay." It has a text label and a screen reader announces it (alert role). It is not shown when the payee made the change more than 30 days ago. |
| Payment details form | A member who edits another member's details sees "You are changing the payment details of NAME". Save asks "Save these changes to the payment details of NAME?" with "Yes, change them" and "Cancel". Nothing is saved before the confirm. |

| # | Element | Purpose |
|---|---|---|
| 1 | Transfer head | The payer and receiver avatars with a dashed arrow, "Marta pays Tiago", and the position "1 of 3". |
| 2 | Amount | A hero number, pre-filled with the transfer. A tap edits it. |
| 3 | Partial hint | "Change it for a part payment." A smaller amount reads "Part payment of €314.52 · pay it all". |
| 4 | After this payment | Each member's balance before (struck through) and after, then "2 transfers left". |
| 5 | Mark as paid | In the footer. Records a settlement without a payment app. More than owed asks first in a sheet, "Pay more than owed?". |
| 6 | Choose a payment | Opens from the position. "Suggested · fewest transfers" lists each transfer; "Or record another payment" has From and To pickers; "With the payment" adds a photo (a receipt or bank screenshot) or another currency. "Use this payment" returns. |
| 7 | Pay | Payment links are on the Pay screen of the payee (D22, D46). |

The wireframe above shows the first sketch; the boards SettleUp, SettleUpPartial, SettleUpPick and SettleUpSettled show the current look.

### g. Scan receipt, check the items, assign them on the form, save (F14, F09)

```mermaid
flowchart TD
  A["Add expense: Scan receipt"] --> C["Photo resized, EXIF removed"]
  C --> S{"Which reader?"}
  S -->|"On this device (default)"| R["OCR in the browser, then the text parser"]
  S -->|"Server (when on)"| D["Upload. Server queues a scan job"]
  R --> P["Progress screen"]
  D --> P
  P -->|"Done"| E["Scanned receipt: check items and charges, tap name, tap items"]
  P -->|"Failed or timeout"| M["Member types items by hand on Scanned receipt"]
  E --> U["Use these items: Add expense, split on Items"]
  M --> U
  U -->|"Open items"| E
  U --> G["Charges shared as each charge says"]
  G --> H["Save expense with receipt attached"]
```

The default reader runs on the device (D33). It needs no server and no connection once the reader files are on the device. The server scan (D20) is optional: when the operator turns it on, the member can choose it. Its photos are uploaded to the group's server, and with the hosted reader sent on to the Claude API of Anthropic. The app says where the photos go once, at the choice of the reader: "Processed on this device. Works offline once the reader is downloaded.", "Better with hard receipts. Uploaded to this server to be read.", or "Better with hard receipts. Uploaded to this server and sent to Anthropic's Claude API." The progress, Scanned receipt, and failure screens do not repeat it, except next to "Try the external LLM instead", which is a new choice, and next to "Check with the external LLM". A scan takes several seconds. The app shows progress. Any member can assign items for any member (D21).

#### g1. Scan and check the items

The scan screen is at `/group/scan`, a sheet path with no tab bar. After a reading it shows Scanned receipt, the items and charges of the reading to check. "Use these items" hands them to Add expense, which is the last step of the same route. A reload of `/group/scan` opens the step the member was on. Saving the form saves the expense. Items with no member yet make an open receipt (g2).

| Step | What the member sees and does |
|---|---|
| Entry | "Scan receipt" on the Add expense screen. It always shows, also offline, because the default reader runs on the device. `GET /v1/scan/status` only decides if the server choice is offered. The answer is kept for the session. |
| Choice | With the server scan off or not reachable: no choice, the photo is read on the device. With the server scan on: one segmented row of two toggle buttons, "On-device OCR" (on at the start) and "External LLM". One or both can be on, never none. Both on means read both ways and compare (g1a). One line under it says what happens for the current choice. |
| First use | The first time, the reader files come from the app's own origin: about 21 MB, or about 7 MB for the smaller reader of a weak device. The capture view says "Getting the reader ready, about N MB, once". The progress view shows the percent. Later scans use the copy on the device, also offline. Offline with no copy: the screen says so and offers "Enter the items by hand". |
| Capture | On a computer, a dashed area takes photos or a PDF dropped anywhere on the window or pasted, with "Choose files" in it; "Scan with camera" stays under it. On a phone, "Take a photo" opens the camera. "Photo or PDF" opens the gallery or the files, with the hint "Got the receipt as a PDF from the shop's app? Pick the file." "Enter the items by hand" opens Scanned receipt with no items. |
| PDF or screenshot | One PDF, always read on the device ([02 Architecture](02-architecture.md) section 13.6). The progress view shows while the pages are opened. Scanned receipt says "PDF, 2 pages, 14 items" and "Read from the PDF's own text". A page that is only a picture is read like a photo, and Scanned receipt says "This page was a picture, so it was read like a photo". No second reading is offered. The totals check and every edit work as for photos. The Photos row does not show. A long screenshot picked on its own is cut into parts and read the same way ("Screenshot, 8 items"). A PDF with photos, two PDFs, a PDF over 10 MB or 12 pages, a locked, damaged or empty PDF: a plain message with "Try again" and "Enter the items by hand". |
| Scan with camera | Device path only. A live view with the paper outlined and one short instruction, also read out by screen readers. Two ways: "Sweep" (the default, for a long receipt) and "Photos". Sweep: the member taps "Start" and moves down without stopping. The sharpest picture of each part is kept. "A little slower" shows when the move is too fast or blurred, and "Keep going" when the camera lost track for a moment. "Done", moving off the receipt, or holding still at the end ends it. The fewest pictures that cover the receipt go on. A phone too slow to follow goes to Photos with a note. Photos: the first comes by itself within about 3 seconds of paper in view, the sharpest of the last moments if the hand is never still. A ring fills on the way. A photo comes each time about a third of the last one is still in view, with no wait for stillness. "Lost my place. Go back to the last line you see in the strip" shows with the last photo when the overlap is lost. No photo is taken while lost, except one after a few seconds, placed by reading. The shutter button always works, and auto capture can be turned off. A short vibration and flash mark each photo. "Details" shows the camera's numbers, and "Copy numbers" copies a short text of them. A small camera picture shows "hold the phone closer". |
| Check the photos | After "Done": the photos joined one under another, as a preview only. Each photo has "Retake" and "Remove". "Add more photos" goes back to the camera. "Read the receipt" reads each photo, as with photos from the gallery. |
| No camera | A browser that cannot open the camera, a refused permission, or a camera that fails gives a plain message. "Take a photo" and "Photo or PDF" stay as before. |
| Several photos | Device path only. A long receipt takes several photos. "Photo or PDF" takes many photos at once. After the first photo, the Photos row of Scanned receipt opens the Photos sheet: the photos in order, each with "Retake" and "Remove", and a way to add another. The tip says: overlap each photo with the last by a few lines, any order works. Up to 12 photos. The server path takes as many photos as the server allows (`max_photos`): up to 12 for the Claude API reader. The capture view says how many. |
| Lines read twice | After a scan of several photos, from the camera or the gallery: a run of two or more lines that reads the same as an earlier run is flagged "Read twice?". The item's sheet shows the item count and the total now, without the copy, and on the receipt. "Remove the copy" removes the run in one tap; "Keep both" keeps it and the choice survives a reload. Nothing is removed without a tap. One item listed twice is not flagged. |
| Prepare | The app resizes the photo and removes EXIF and other metadata. For the server, within the limits that the status answer gives. For the device reader, the photo is also made grey and, if small, larger. |
| Progress | A bar and the stage in words. Device: getting the reader ready (with percent), starting the reader, reading. Server: preparing, sending, waiting in line, reading (the app reads the job every 2 seconds). "Cancel" stops the run, ends the reader worker, and goes back to the camera view. A device run stops by itself after 2 minutes. |
| Scanned receipt | The reading as cards the member can edit. See the first table below. |
| Use these items | Opens Add expense as the form step, with the items and charges on the Items tab of the split card. See the second table below. |

| Scanned receipt part | What the member can do |
|---|---|
| Header | "Scanned receipt" and the item count. The red trash, "Clear all", asks first ("Clear the scanned receipt?") and then throws the reading away. |
| Receipt card | How it was read: "read with on-device OCR", "read with the LLM", or "typed in". "See the photo" opens the viewer (g1b); a tap on a line there finds it. With photos in memory, "Photos" with small pictures opens the Photos sheet: add, retake, or remove a photo reads the receipt again, and the member's edits are kept. "Compare with the LLM" or "Compare with on-device OCR" reads it again with the other reader (g1a). The keep switches (see Keep the pictures). Typed by hand with nothing to show, the card is hidden. |
| Choosing items for | One chip for each member, as in Assign items (g2). It is the same screen: a tap on an item gives it to everyone chosen or takes it back. On a wide window each row also has a toggle for every member of a small group. |
| Items card | One row for each item: a tick, name, who had it, price, and a flag when it needs a look. "Add item". "Edit" opens the Item sheet: name, total, quantity, and the places of the item on the receipt. A combined item can be swiped through its places, split off with "Not a …", split with "Split all", or joined with "Combine with…". |
| Charges card | Tax, tip, discount, and named fees. "Add tax, tip or charge" offers Tax, Tip, "Fee or charge", and Discount. Each charge opens its own sheet. Tax has "Rate %", "Already in the prices", and "Applies to" all items or some items. A fee has a name typed in place ("Service charge" when it has none). Tax, tip, a discount, and each fee have "Split it": By item value (the default), Equally, or One person. |
| Flags | A coloured mark on a line says why it needs a look: "Maybe £ 2.75?" (the price that makes the total add up), "Hard to read", "Read twice?", "OCR and LLM differ", "Only the LLM found this", "Only OCR found this", or "Tax B?". |
| What each reader found | After a compare, a line the readers disagree on shows what each reader read, with "Use what … read" for each. A line only one reader found can be added or left out. |
| Checks | Under the cards: the merge summary of several photos or a PDF, the readers' notes, and the warnings of the scan. |
| Check with the external LLM | Device path only, when the server scan is on and the reader needs help: the items do not add up to the printed total or subtotal, no total was read, or only the total was read. The warnings above already say what is wrong, so the offer is only the button and where the photos go. The tap is the consent: the photos and the text the device read are sent, and the two readings open side by side with the lines where they differ marked. Items of the server reading are placed with the device's OCR boxes. "Try the external LLM instead" is still offered after a device failure, and replaces the draft. |
| Total check | A red card above "Use these items" when the items and charges do not add up to the printed total: "Items £ 40.20 · receipt total £ 41.00", how much less or more, and two fixes: "Add an adjustment line of £ 0.80" (one item with the difference, to assign like any item) or "Use the sum of the lines". |
| Keep the pictures | One choice for every way of reading: "Keep the scanned lines", with the hint that they are uploaded and stored on the server with the expense, so the group can view them later from the expense. Device path: on at the start. It keeps the processed strips, cut from the first item to the totals, as photos of the expense. While it is on, "Keep the whole redacted receipt" keeps the strips uncut and "Keep the original receipt" (off at the start) adds the photos as taken. Server path, one photo or several: off at the start; on keeps the photos as taken. The demo group shows why it keeps no pictures in place of the choice. More pictures than an expense holds: the screen says so and the expense is saved without pictures. See g1b. |
| Desktop | Three columns: the receipt picture with a box on each read line, the cards, and the open item. A tap on a box opens its item. |

| Form step part | What the member sees and does |
|---|---|
| Form | Add expense, as in c, with the amount set to the items and charges. The amount follows the items while the split is on Items. The split includes the members active on the date. |
| Scan pill | In the header, "Scan" goes back to Scanned receipt with the form kept. |
| Items tab | Who had what so far, read only. "Open items" goes back to Scanned receipt with the form kept, to give out the items. Giving one to someone puts the split back on Items. |
| Save | Saves the expense with the receipt. With items that have no member yet it is an open receipt, and its row in the list says how many items are left to assign. |

| Refusal or failure | Message ends with |
|---|---|
| Scans for today used up | The limit and when to try again, then "Enter the items by hand". |
| Busy | When to try again, then "Try again" or "Enter the items by hand". |
| Photo too big | "Try again" with a new photo, or "Enter the items by hand". |
| Not an image | The same. |
| Scan took too long | The same. |
| Scan service not working | The same. |
| Answer could not be used | The same. |
| No items found (not a receipt) | The same. |
| Offline (server path) | "Enter the items by hand". It saves on the device. |
| Server scan off or no access | "Enter the items by hand". |
| Reader could not be downloaded | "Try again", "Try the external LLM instead" (when on), or "Enter the items by hand". |
| Offline and no reader on the device | "Enter the items by hand". |
| Not enough memory | Close other apps and "Try again", or "Enter the items by hand". |
| No text found | A better photo, or "Enter the items by hand". |
| Reading took too long | A closer, flatter photo, or "Enter the items by hand". |

| Question | Answer |
|---|---|
| Does the photo go to the server? | Device path: never. The photo is read in a worker on the device and no request carries it. Server path: yes, to the scan only, and the server drops it when the scan ends. With the hosted runtime the server also sends it to Anthropic to be read. On the device path the processed picture is kept with the expense unless the member turns it off, and the originals only when the member turns that on. On the server path the photos are stored only when the member turns on "Keep the scanned lines". |
| A finished job answers once. What if the member leaves Scanned receipt or the form step? | The draft waits in the session storage of the tab, as text fields only (never the image). A reload or a step back shows it again with a note. It is removed on save or "Clear all". |
| Are scanned words safe? | They are shown as text in fields and lines. They never run as markup. The member checks them before saving. |
| Does the scan change balances? | No. Only the saved expense does, and an open receipt adds 0 until every line has a member. |

| # | Element | Purpose |
|---|---|---|
| 1 | Receipt summary | Shows venue and total. |
| 2 | Member picker | Selects the member who gets the tapped items. Any member can be selected. |
| 3 | Item rows | Name and price of each line. |
| 4 | Assign circles | Tap to assign. Several members share an item equally. |
| 5 | Service row | Shared in proportion to assigned items (D21) by default. The receipt can split it equally between everyone with an item, or give it all to one person (04 Algorithms 3.16). |
| 6 | Totals | Each member total. Sum equals the receipt total. |
| 7 | Save | Saves the expense with item shares. |

#### g1a. Compare the two readings

A receipt can be read on the device and on the server. The member can see both and keep the best of each line. It is always a choice.

| Step | What the member sees and does |
|---|---|
| Capture setting | With the server scan on, the reader control on the capture view is two toggle buttons, "On-device OCR" and "External LLM". Only "On-device OCR" is on at the start. Both on: the receipt is read on the device, then the words about the server come, then the photos go to the server after a tap, and the compare view opens. One is always on: pressing the only one that is on does nothing. |
| Entry | On Scanned receipt, a device reading has "Compare with the LLM" and a server reading has "Compare with on-device OCR", both in the Receipt card. Both need the photos in memory. |
| Photos gone | After a reload the photos are gone. Scanned receipt says so and offers "Choose the photos again". The receipt is then read both ways. |
| Words first | For the server, a step shows the same words as the capture view. They say when the photos go on to Anthropic. Nothing is sent until "Send the photos and compare". "Not now" keeps Scanned receipt as it was. |
| Second reading | A normal server scan: progress, "Cancel", and the usual failure messages. If the server takes fewer photos, the compare view says "Only N of the photos were added". A failure or a cancel goes back to Scanned receipt as it was. |
| Compare view | A header for each reading: which reader, the lines, what they add up to, the printed total, and "Adds up to the printed total" or "Does not add up". Then one row for each line that differs, both readings side by side on a wide screen and stacked on a phone. Lines that agree are folded behind "n lines agree". |
| Differences | A field that differs shows the sign for different, its name, and a tint. A line only one reader found says "Only on the device" or "Only on the server". |
| Choices | Each row has a radio choice. It starts on the reading that adds up, or on the current draft when neither does. "Use all from on-device OCR" and "Use all from the external LLM" set every row. The totals and the tax table have one choice of their own. |
| Footer | "With these choices the lines add up to X. Printed total Y." and the difference. It changes as the choices change. |
| Use or leave | "Use this result" writes the lines, the totals, and the tax table into Scanned receipt. The member's own edits and the form's description, date, category, and payer stay. "Back" leaves Scanned receipt as it was. |

After "Use this result", Scanned receipt itself shows where the readers disagree. Each such line has the flag "OCR and LLM differ", "Only the LLM found this", or "Only OCR found this", and its sheet shows "What each reader found" with "Use what … read". A tap settles the line, and so does a hand edit. Lines both readers agree on show nothing. Open flags do not stop "Use these items". The flags and the second reading are not saved with the expense.

#### g1b. See what the reader sees, and where each line came from

| Step | What the member sees and does |
|---|---|
| Viewer | "See what the reader sees" on the camera review, and "See the photo" on Scanned receipt. It opens on a dark screen. "Original" shows the photo with the paper outline. "Processed" shows the flattened, straightened picture the reader read, with the steps in words. "Joined" shows all processed pictures one under another in receipt order. Zoom with the buttons, a pinch, or the keys; drag to pan; "Next" and "Previous" move between photos. Escape closes it. On the server path the viewer is called "See what will be sent" and shows exactly the pictures that go to the server. |
| Lines in the viewer | In "Processed" and "Joined", each read line has an outline. A tap on it closes the viewer and opens that line's item. |
| Compare | A mark that is open shows the same crop beside the two readings. |
| After save | A tap on an item of the expense opens it in place: its name as the receipt has it with a copy button, the crop of the kept picture around its line, and who had it. An item read in several places has a crop for each: swipe it, or tap a dot. One item is open at a time. An item's sheet in Assign items shows the same crop. "See the receipt picture" opens the joined pictures. Every member sees them after sync. An item added by hand, or whose picture was removed, shows no crop. |

#### g2. Assign items

The assign screen is at `/expenses/:expenseId/assign`. A receipt is stored as an expense before every line has a member (open receipt, D21). Any member opens the screen and taps. It is the items screen of a new expense and of a scan, as a full-screen sheet over the expense. There is no Save button: each tap is saved on the device at once, and a change of an item or a charge when its sheet closes.

| Part | What the member sees and does |
|---|---|
| Header | Back to the expense, title "Assign items", and "7 items". |
| Choosing items for | The name of the receipt, and one chip for each member. This device's member ("You") is chosen at the start. A tap on a chip chooses that member too, or leaves them out, so several can be chosen at once. With no one chosen the label says "Choose who had the items" and the rows take no tap. The chips stay under the header. |
| Item rows | A tick circle, the name, the tax code and coupon under it if the receipt has them, the initials of who had it, and the price. A tap adds every chosen member to the line. When all of them have it, a tap removes them. The tick shows when all of them have it. Several members on one line share it equally. |
| Edit | Opens the item's sheet: name, amounts, who had it and how many each had ("Ana 2 of 3"), the receipt picture, delete. |
| Add item, and the Charges card | As on a new expense. The amount of the expense follows the items and charges. |
| Totals | Each member's total with the parts (items, discount, tax, service, tip), the part that no one has yet, and the receipt total. They update with each tap. |
| Footer | "3 items left. Not in balances yet." or "All assigned", over "Split the rest" and "Done". |
| Split the rest | Gives each line with no member to every member who was active on the expense date, with equal shares. |
| Give me the rest | Gives each line with no member to the chosen members only. The text says "Give Ben the rest" when Ben is chosen, and "Split the rest among the 2 chosen" when two are. |
| Clear my items | Removes the chosen members from every line. The text says "Clear Ben's items" when Ben is chosen, and "Clear 2 people's items" when two are. |

| State of the receipt | Shares | Balances | List and home |
|---|---|---|---|
| Open | The payer lines | Adds 0 | Badge "Open receipt" on the row. The home screen says "1 receipt has items to assign". |
| Counted | The item split shares | Counted | No badge |

| Question | Answer |
|---|---|
| How is a tap saved? | As an `expense.items_assigned` event in the outbox. Taps made within 0.3 seconds of each other become one event with several rows. |
| How is a changed item, a new item or a charge saved? | As one `expense.updated` when its sheet closes, with the people of the state at that moment, so no tap is lost. If another device changed the receipt first, the change is not saved and a notice says so. |
| Does it work offline? | Yes. Taps wait in the outbox as pending and show at once. They sync when the device is online. |
| What if another member taps at the same time? | The screen reads the live state, so their taps appear with no reload. Your taps that are not sent yet stay on top. Rows merge by line and member, so two members on one shared line both stay on it. |
| Is there a conflict notice? | Never. Taps merge, so the server never sets the conflict flag for this event. |
| What if the expense is edited on another device? | A notice says the receipt changed, and the lines show the new version. Taps go on against it. |
| What if the expense is deleted on another device? | The screen says so and queues no more taps. |
| What if the expense no longer uses the item split? | The screen says there is nothing to assign and links to the expense. |
| What does the activity log show? | One row for each member session: "Ana chose 3 items on Dinner". A pause of more than 10 minutes starts a new row. |

| Other screen | Receipt part |
|---|---|
| Expenses list | Open receipts show the badge "Open receipt", also in the row name. The row opens the assign screen. |
| Expense detail | The lines with who had what, the extras, the state line, each member's total so far (open receipts), and the button "Assign items". |
| Add and edit expense | A receipt line can have a negative price. It is a discount line. Weights, quantity, service charge, and how the service charge is split stay when a saved receipt is edited. |

### h. Set up a recurring bill (F05)

```mermaid
flowchart TD
  A["More: Recurring bills"] --> B["New recurring bill"]
  B --> C["Title, amount, payer, category"]
  C --> D["Frequency: weekly, monthly, yearly"]
  D --> E["Start date and split or preset"]
  E --> F["Preview: next 3 dates"]
  F --> G["Save"]
  G --> H["System posts expenses on each date"]
```

A row in the list opens the editor. Pause, Resume, and Delete are in the editor. Presets work the same way: tap a preset to edit it, and Delete is in the editor. So do Item names, where each row has the readable name and the receipt's name under it.

Day 31 moves to the last day of shorter months (D18). Posted expenses show the author "System" in the activity log.

### i. Member moves out mid-month; new member moves in (F06)

```mermaid
sequenceDiagram
  actor A as Ana
  participant App
  A->>App: Members, Chloe, Last day, 15 Nov
  App-->>A: Chloe is inactive after 15 Nov
  A->>App: Add member Dan, Move in, 16 Nov
  A->>App: Add expense dated 20 Nov
  App-->>A: Default participants: Ana, Ben, Dan
  Note over App: Chloe stays in history. Her balance stays until settled.
```

No member is deleted (D14). Expenses up to 15 Nov keep Chloe in the default participants.

### j. View activity log, see a change diff, rollback (F08)

```mermaid
flowchart TD
  A["Activity tab"] --> B["Newest event first"]
  B --> C["Tap entry"]
  C --> D["Diff: before and after"]
  D --> E["Tap Rollback"]
  E --> F["Confirm: Restore this version?"]
  F --> G["New rollback event"]
  G --> H["Balances update. Log shows the rollback."]
```

Rollback adds a new event. No event is deleted (D05).

| # | Element | Purpose |
|---|---|---|
| 1 | Filter chips | All, Expenses, Payments, Edits, or Mine (this member's own changes). Own entries say "You". |
| 2 | Entry title | Who did what. |
| 3 | Time and device | From the event record (D02). |
| 4 | Change summary | Before and after values. |
| 5 | Rollback | Restores the earlier state with a new event. |
| 6 | Bottom navigation | Activity tab is active. |

### k. Splitwise import and export (F13)

```mermaid
flowchart TD
  A["More: Export and import"] --> B{"Choose"}
  B -->|"Import"| C["Pick a file from another app: Splitwise or Settle Up"]
  C --> D["Map members: name in the file to member or new"]
  D --> R["Rates: Splitwise needs one for each currency other than the group currency. Settle Up uses the file rates unless the member enters own rates."]
  R --> E["Preview: counts, totals, warnings"]
  E -->|"Confirm"| F["Events created. Group home."]
  E -->|"Back"| D
  B -->|"Export"| G["Choose CSV, PDF, or JSON"]
  G --> H["File downloads"]
  B -->|"Restore"| J["Pick a Balance JSON file"]
  J --> K["Preview. Nothing saved yet."]
  K -->|"Make a new group"| L["New group with a new link. History is sent in batches."]
```

| Output | Where | What it holds |
|---|---|---|
| CSV | Settings, Export and import | One file for expenses and payments, one for balances, one for budgets. The first has one column for each member. The budgets file has one row for each monthly budget, with the spent and left amounts of the month that holds today. |
| PDF | Settings, Export and import, Open the summary | A print page with balances, transfers, expenses, budgets, and totals by category. The Budgets table compares spending with each budget when the period is one whole month. Else it lists the budget amounts. The browser prints it. Choose "Save as PDF". |
| JSON | Settings, Export and import | Full history, no link, no PIN, no device data. Photos are not in it, only their details. |

Restore always makes a new group. The old group does not change. Photos are not restored. Every file is made on the device and nothing is sent.

The preview shows expense count, date range, and resulting balances. Nothing is saved until the member taps Import. The rate step appears only when the file has rows in other currencies (04 Algorithms section 10.5).

| Step | Screen | Notes |
|---|---|---|
| 1 | Choose file | Entry: Settings, Import from another app, or a link on the export screen. Size limit 5 MB. The file is read on the device in a worker. The app is detected from the header and shown on the next step. When the header fits no app, the member chooses Splitwise or Settle Up. A note says that the Settle Up format has not been checked against a real export yet. |
| 2 | Match members | Each column: new member, existing member, or leave out (only when it has no amount). |
| 3 | Exchange rates | Splitwise: one rate for each other currency. Settle Up: the rates in the file are used, and only a currency with no usable file rate is asked for. "Enter my own rates" asks for every other currency. Same field as "Enter my own rate" on an expense. |
| 4 | Check | Counts, dates, one balance table for each currency (total row against the import, with the words "Matches" or "Differs"; a Settle Up file has no total row, so the balance from the file's rows is shown), warnings, left out rows, and problems with line numbers. Import stays off while a problem is open, and while the file is too large for one import (the counted size is over the batch cap of the server). Then the message says to split the file. |
| 5 | Importing | Before the first push the app checks that the group has room: its event count plus the import must stay under the group limit. If not, or if the batch is over the byte cap of the server, it stops with a clear message and sends nothing. Entries go in order, in several pushes. The last entry is sent only when all the others are on the server. |
| 6 | Done | Shown only after the server accepted the last entry. Links to the activity log. |

| Case | What happens |
|---|---|
| Connection lost or page closed | The import stops. Settings shows "An import is not finished". Opening the wizard continues it with the same entries. |
| Server refuses an entry | The last entry is never sent, so nothing shows in the group. The member can cancel the import. Cancel closes the batch on the server and a new import gets a new batch ID. The activity log shows a cancelled import as "cancelled an import". |
| Rates not ready on the server | A restore that the server refuses with `RATE_UNAVAILABLE` says that the server has no rate history for those dates. |
| Import left open by another device | The import screen shows who started it and when. Any member can tap "Close unfinished import" and confirm. This sends `batch.rolled_back` for the batch and frees its place. |
| Undo | Activity shows the import as one row with "Undo import". It removes every entry of the import and archives the members it added. |

### l. Conflict notice after sync (D07)

```mermaid
sequenceDiagram
  actor Ben
  actor Ana
  participant Server
  Ana->>Ana: Offline: edit Dinner to £64.00
  Ben->>Server: Online: edit Dinner to £62.00
  Ana->>Server: Sync: push edit
  Note over Server: Last writer wins. Ana's version is current. Both versions stay in the log.
  Server-->>Ana: "Ben also changed Dinner. Your version is now shown."
  Server-->>Ben: "Ana changed Dinner after you. Their version is now shown."
```

Last writer wins for the whole entry (D07). The notice shows each lost field with both versions. No data is lost.

| Device | Notice | Buttons |
|---|---|---|
| Ben: his change was replaced | "Ana changed Dinner after you. Their version is now shown." On the expense's own page it reads "changed this". | "See both versions", "OK" |
| Ana: her change won | "Ben also changed Dinner. Your version is now shown." | "See both versions", "OK" |
| Ben edited, Ana had deleted Dinner first | "Ana deleted Dinner before your change arrived. Your change is saved, but Dinner stays deleted." | "Restore with my change" (`expense.restored`), "OK" |

"See both versions" opens the Both versions sheet from the bottom. It has one row for each field that differs, under "Shown now · Ana" and "Yours". "Keep shown" closes it. "Use mine" puts this member's version back with a rollback.
| A third device | No notice. The activity log shows both versions (F08-A5). | None |

| Rule | Value |
|---|---|
| No notice | Both changes are the same. The replaced change was a rate confirmation (D13). A later change brought the lost values back. |
| One notice | One for each conflict on each device that made one of the two changes. Two own offline edits after another change make one notice. |
| Seen state | Kept on each device. It does not sync. It survives a reload. |
| Bound | The banner shows 3 notices. A line counts the rest, with "Open the activity log" and "Close all conflict notices". A device keeps at most 50 unseen and 100 seen rows for each group. |
| Changes to deleted entries | A change to a deleted payment, preset, or recurring bill is refused. The notice says "was deleted on another device". Several refused changes of one entry make one notice. |

### m. View summaries (F15)

```mermaid
flowchart LR
  A["Summary tab"] --> B["This month, This year, All, Custom"]
  B --> C["By category with budget bars"]
  B --> H["Heat grid by day, Week column"]
  B --> D["By month"]
  B --> M["By member"]
  D -->|"Tap a month"| MO["Month: its days"]
  H -->|"Tap a week total"| W["Week: day bars"]
  W -->|"Tap a day"| DY["Day: its expenses"]
  DY -->|"See in Expenses"| EX["Expenses tab, filtered"]
```

Charts compute on the device (D23). Whole amounts show on the year and All views.

| Part | Rule |
|---|---|
| Periods | This month, This year, All, Custom (From and To). Custom up to 62 days shows the day grid; longer shows months. |
| Drill down | Year → month → week → day. An opened view replaces the period control with a breadcrumb, "× 2026 › Jun › Mon 8" (named "Where you are"). Each part goes back up; × returns to the periods. Back pops one level. |
| By category | Tiles with line-art icons and a bar each. The group budget is the first row, "Whole group". A budget row reads "€60.00 of €100" and "Budget €100 this month · €40.00 left"; an opened past month says "left in May". The year view uses 12 × the monthly budget. "All 8 categories ›" shows the rest. |
| By month | The recent six months; "Show Jan – Jun" opens older ones. "Tap a month to see its days." |
| By member | Share and paid for each member. "Share = what each person used." |

Categories and budgets live under More, Categories (F15-A12). The page lists "Group budget" (Whole group), "Your categories", "Built in", and "Deleted · N" with Restore. At the limit the heading reads "N of 30". Every top-level category opens its page. It shows spending this month, "Monthly budget", and its sub-categories. "Monthly budget" opens a sheet with Amount, "Save budget", and "Remove". Your own categories have "Edit" in the header. The editor has the name, a grid of line-art icons, and "Inside": Top level or a parent, with "More…" for the rest. Budgets are monthly only.

The wireframe below is the first sketch. The boards Summaries, SummaryYear, SummaryMonthOpened, SummaryWeekOpened, SummaryDayOpened, Categories and CategoryDetail show the current look.

| # | Element | Purpose |
|---|---|---|
| 1 | Period selector | Previous and next month. |
| 2 | Donut chart | Spending share by category. |
| 3 | Legend | Category, colour, amount. Also readable as text. |
| 4 | Monthly bars | Last four months. Current month is dark. |
| 4a | Heat grid by day | A calendar, Monday first, above the donut (D45). Darker cells mean more spending. Each day is a button named "Mon 8 June, €148.00, 4 expenses". A line under the grid reads the chosen day, first the busiest. A legend runs from less to more and names the peak. Arrow keys move between days. A long range shows its last 14 weeks. |
| 5 | Filters | Limit by member or category. |

### n. The group was deleted while this device has unsent changes (D27, security review T7)

| Case | What the device does |
|---|---|
| The server answers 410 `group_deleted` and nothing is unsent | The group and its data leave this device at once. The deleted screen shows "This group was deleted" once, with "OK". |
| The server answers 410 and this device has unsent changes | The data stays. Sync is stopped for the group. The app shows the deleted screen with the count of unsent changes, "Export my copy", and "Remove from this device". Every group screen leads to this screen until the member removes the group. |
| "Export my copy" | Saves the JSON copy built from the local data, with the unsent changes included. It can run again. |
| "Remove from this device" | Wipes the group, the outbox, and the photos from this device. Then the usual deleted screen shows with "OK". |
| This device deletes the group itself | The member already saw the warning about unsent changes. The data leaves the device at once. |

## 4. Pictures of the screens

The design canvas boards and the app, side by side for each screen, are in [docs/design](../docs/design/README.md).

## 5. UX rules

### Sync and offline indicator states

| State | Pill text | Look | Member action |
|---|---|---|---|
| Synced | No pill. Screen readers hear "Synced". | Nothing shows (D49) | None |
| Offline | Offline | Hollow ring on grey | Keep working. All changes save on the device. |
| Pending | "n waiting" | Dot with count | None. Sync starts when the signal returns. |
| Syncing | Syncing | Moving ring on the accent tint | None |
| Conflict | "Changed by Ben" | Dark pill | Tap to read the notice. |
| Provisional rate | Provisional | Clock icon beside the amount | Wait for sync or enter a rate. |
| Rate confirmed | "A final exchange rate replaced a provisional rate. Balances changed." For more entries: "Final exchange rates replaced n provisional rates. Balances changed." | Notice with OK | Tap OK. |
| Sync error | "Cannot sync. Retry" | Red pill | Tap to retry. Data stays safe. |

The pill shows only when the group is not synced (D49). When it shows, it always has a text label. Colour is never the only signal.

### Landing and entry screens

| Part | Rule |
|---|---|
| App bar | A floating pill. The mark and the word "Balance", as a link to the landing. Group screens show the mark and the group name. |
| Landing | One heading: "Split bills with friends". Then one line on what the app does, "Scan a receipt, split the bill, and settle the tab.", and six points on what it does. A theme switch (light or dark) sits at the top; it shows only here, and the pick is kept on the device. From 960 pixels wide the landing is a two-column desktop page with "How it works" and a drawn example group. |
| Actions | Open server: "Create group" and "Restore from a file". Closed server: an invite card, "Groups are made by invite here", in its place. A device with groups shows "Your groups", each with its people, when it was last opened and where you stand; a group with no name picked yet says "Who are you?". Above the list, one total over all groups says "You owe" or "You are owed" (core `overallBalance`): in the currency most groups use, others converted at the latest cached rate. It leaves out the demo group and groups with no name picked, and is hidden with fewer than two groups to add or when a rate is missing. With the demo on, "Try the demo" follows (D36). "Have a group link? Open it in this browser." closes the page. |
| Layout | The app bar, the notices and the content share one column with the same left edge. Entry screens have a soft wash and a faint dot pattern behind them. Group screens have a plain background. |

### Back

| Rule | Detail |
|---|---|
| Back is "up" | The back arrow goes to the parent of the screen, never to a deeper screen. |
| Parent | Each screen has a fixed parent. A link that opens a screen from somewhere else passes its origin, and the origin is then the parent. Example: Add expense opened from Balances goes back to Balances. |
| No loops | When the parent is the page right before this one, Back returns to it as it was, with the typed text still there. Otherwise Back replaces the screen with its parent. The history never grows Add, Scan, Add, Scan. |
| After a reload | Back still goes up, to the origin when it is known, else to the fixed parent. |

### Empty states

| Screen | Message | Action |
|---|---|---|
| Group home, no expenses | "No expenses yet." | Button: Add the first expense |
| Group home, all settled | "All settled up." | None |
| Activity log | "No activity yet." | None |
| Presets | "No presets. Save a split to make one." | Link to split editor |
| Recurring bills | "No recurring bills." | Button: New recurring bill |
| Summaries | "No spending in this month." | Button: Previous month |
| Members (alone) | "You are the only member." | Button: Share link |

### Error messages

| Rule | Example |
|---|---|
| Say what happened, then what to do. | "£2.00 to go. Add it to a member." |
| Use short sentences. No codes. | "Cannot reach the server. Your changes stay on this device." |
| Name the field. Show the message beside it. | "Amount: enter a number above 0." |
| Never blame the member. | "This link does not work. Ask for a new group link." |
| Keep typed data after an error. | The form keeps all fields. |

### Accessibility

| Area | Rule |
|---|---|
| Contrast | Text 4.5:1 or more. Large text and icons 3:1 or more. |
| Touch target | 44 by 44 px minimum. 8 px gap between targets. |
| Screen reader | Every button and icon has a label. Example: "Rollback Ana added Groceries". |
| Charts | Each chart has a text table with the same numbers. |
| Colour | State never depends on colour alone. |
| Focus | A 2 px accent ring, 2 px away from every control. Logical tab order. |
| Text size | Layout works at 200% text size. |
| Motion | Respect the reduced motion setting. |
| Live regions | Announce sync state changes and conflict notices. |

### Money input

| Rule | Detail |
|---|---|
| Keypad | Numeric keypad with decimal key. |
| Separator | Accept "." and ",". Show the device locale format. |
| Decimals | Follow the ISO 4217 minor units. GBP has 2. JPY has 0. |
| Storage | Integer minor units. No floating point (D09). |
| Sign | An expense amount is above 0. A refund is stored as a negative amount (D31); new refunds come from Refund on a saved expense (D39). Balances show + and -. |
| Paste | Remove symbols and spaces. Show the cleaned value. |
| Currency | Always show the code or symbol beside the amount. |
| Sums | The big amount of a form takes a sum with + − × ÷ (core `readSum`). While it is typed in on a phone, a bar over the label holds the four keys and the total. The form only ever gets the total, rounded half away from zero, and leaving the field leaves it there. |
| Split fields | Show the remaining amount live. Block save until it is 0. |
| Rounding | Largest remainder method. Show the extra minor unit on the share (D10). |
| Foreign amounts | Show original and base amounts together (D11). |
