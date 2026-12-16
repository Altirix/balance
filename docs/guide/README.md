# User guide

This guide is for you if someone sent you a Balance link, or you want to split bills with others.
It follows the order in which you use the app. Each part says what to tap, with the words you see on the screen.

To run your own server, read the [operator guide](../../deploy/README.md) instead.

## Quick start

1. **Open the group link** that a member sent you. Use the browser on your phone.
2. **Tap your name** on the "Who are you?" screen. The phone remembers it.
3. **Tap "Add expense"**, enter the amount and a description, and tap **"Save expense"**.
4. **Open the Balances tab** to see who owes whom, and the fewest payments that settle it.
5. **Tap "Settle up"** when someone pays, then **"Mark as paid"**.

That is all you need. The rest of this guide explains each step and the other features.

## Contents

| Part | What you do there |
|---|---|
| [1. Get into a group](#1-get-into-a-group) | Open a link, create a group, or try the demo |
| [2. Add an expense](#2-add-an-expense) | Amount, description, who paid, date, category |
| [3. Choose how to split](#3-choose-how-to-split) | Equal, Shares, Exact, items, presets |
| [4. Several payers and refunds](#4-several-payers-and-refunds) | When more than one person paid, or money came back |
| [5. Scan a receipt](#5-scan-a-receipt) | Photos, a PDF or the camera, check the lines, compare two readers |
| [6. Say who had what](#6-say-who-had-what) | Assign receipt items to people |
| [7. Balances and settling up](#7-balances-and-settling-up) | Suggested payments, pay links, mark as paid |
| [8. Members](#8-members) | Add people, move out, move back in |
| [9. Recurring bills](#9-recurring-bills) | Rent and other bills that repeat |
| [10. Categories, summaries, and budgets](#10-categories-summaries-and-budgets) | Where the money goes |
| [11. Currencies](#11-currencies) | Costs in another currency |
| [12. Activity and undo](#12-activity-and-undo) | Who changed what, and how to undo it |
| [13. Offline and syncing](#13-offline-and-syncing) | Using the app with no signal |
| [14. Keep the group safe](#14-keep-the-group-safe) | PIN, new link, lock your details with an account |
| [15. Move your data](#15-move-your-data) | CSV, PDF, full copy, import from Splitwise or Settle Up |
| [16. Leave or delete a group](#16-leave-or-delete-a-group) | Remove it from your phone, or for everyone |
| [17. Install on your phone](#17-install-on-your-phone) | Open Balance like an app |
| [Good to know](#good-to-know) | Privacy in plain words |

The app has five tabs at the bottom: **Balances**, **Expenses**, **Activity**, **Summaries**, and **More**.

## 1. Get into a group

You do not need an account, an email, or a password. The group link is the key.

### Join with a link

1. Open the link that a member sent you.
2. The app shows "Who are you?". Tap your name in the list.
3. If your name is not there, tap **"I am not listed. Add me"**. Type your name and tap **"Add me"**.

Only this phone remembers who you are. To change it later, open **More**, then **"Settings and privacy"**, and tap **"Change"** under "This device".

If the app says "This link does not work", the link is wrong or was replaced. Ask a member for the new link.

### Create a group

The start page shows the Balance logo. If the server lets anyone make groups, it has a **"Create group"** button.

1. Tap **"Create group"**.
2. Enter the **Group name**, for example "Flat 12".
3. Choose the **Base currency**. Balances show in this currency. You cannot change it later.
4. Check the **Time zone**. The default is the zone of your phone.
5. Enter **Your name**. Add **Other members** now, or later.
6. Tap **"Create group"**.
7. Tap the link to copy it, or tap **"Share link"**. Send the link to the others. Then tap **"Continue to group"**.

Some servers let only the person who runs the server create groups. Then the start page says: "New groups are created by the person who runs this server. Ask them for a link." Ask that person for a link, then join as above.

### Try the demo

Some servers show **"Try the demo"** on the start page. It opens a sample group with made-up people and expenses, so you can try the app first. The demo is public: anyone can see and change it, so never put real names or amounts in it. It starts again from the sample data every few hours, and the group shows when. Photos, a PIN, a new link, payment details, imports, and delete are turned off there.

### Share the link later

Tap **"Share link"** on the Balances tab, or on the Members screen. Send it only to the people in the group. Anyone with the link can open the group.

## 2. Add an expense

<p align="center">
  <img src="../img/screens/02-add-expense.png" width="240" alt="The Add expense form">
</p>

To add an expense:

1. Tap **"Add expense"** on the Balances tab or the Expenses tab.
2. Enter the **Amount**. Use a dot or a comma for decimals.
3. Enter a **Description**, for example "Groceries".
4. Check **Paid by**, **Date**, and **Category**. The app picks a category from the description and marks it **Suggested**. To change it, tap **Category** and pick another one from the list.
5. Tap **"Save expense"**.

By default, everyone who is a member on that date shares the cost equally. To change that, see [Choose how to split](#3-choose-how-to-split).

To add a photo of the bill, tap the grey **+** tile at the end of the photos under **Photos** (or **"Take photo"** on a phone). Photos upload after you save. To remove one, tap the **x** on its corner and confirm; the activity log can bring it back.

To change or remove an expense, open it from the **Expenses** tab. At the end of the page, tap **"Edit expense"** or **"Delete expense"**. Delete asks first. The activity log keeps the history.

To find an expense, type in **Search expenses** at the top of the Expenses tab. Every word must match.

| Type | Finds |
|---|---|
| `taxi`, `Ben`, `water` | Words in the name, the note, the receipt items, the category, the people, or the currency. A category also finds its sub-categories. |
| `12.50`, `12,50`, `£12.50` | That amount: the total, a receipt item, or a share. `12` finds £12.00 to £12.99. |
| `over 50`, `>50`, `under 20`, `10-20` | Totals in that range. |
| `march`, `mar 2026`, `12/03`, `2026-03` | Dates, day first: `12/03` is 12 March. |
| `today`, `yesterday`, `last week`, `this month` | Recent dates. A week starts on Monday. |
| `1 dec to 7 dec`, `between 1 dec and 7 dec`, `since 3 dec`, `before march` | Date ranges, both ends included. `after` and `before` leave out the day itself. A date with no year is the most recent one. |

A word that looks like an amount or a date is also found as text: `2026` finds "Flight 2026". Accents and capitals do not matter. The line under the box shows the count and the total, such as "7 expenses, £212.40". Search works offline. Opening an expense and going back keeps the search.

On a long list you can also filter by category or by payer. **"Mine"** shows only the expenses you paid or have a share in. The filters and the search work together.

## 3. Choose how to split

<p align="center">
  <img src="../img/screens/03-split-editor.png" width="240" alt="The split editor with shares">
</p>

In the expense form, tap **"Edit"** next to **Split**. Pick a method at the top, then tap **"Apply split"**.

| Method | Use it when | What you enter |
|---|---|---|
| **Equal** | Everyone pays the same | Tick who shares. Tap "Everyone" or "No one" to start. |
| **Shares** | Some pay more, such as 60/40 or a couple as 2 | A number for each person. A share of 2 pays twice as much as 1. For 60/40, enter 60 and 40. |
| **Exact** | You know each amount | An amount for each person. They must add up to the total. |

Each person had different things? Scan the receipt, or tap **"Scan receipt"** and then **"Enter the items by hand"**. Then say who had each item. See [Say who had what](#6-say-who-had-what). A saved receipt opens on its own **Item** tab.

The line at the bottom shows if the split adds up. It says, for example, "£46.00 of £48.00 split. £2.00 to go."

Cents that do not divide evenly go to some members, so the shares always add up to the total.

### Save a split as a preset

A preset saves a split that you use often, such as "Rent 60/40".

1. In the split editor, choose **Shares** and fill it in.
2. Tap **"Save as preset"**, give it a name, and tap **"Save preset"**.

Next time, pick it under **Preset** in the expense form. To change or delete presets, open **More**, then **Presets**.

## 4. Several payers and refunds

**Who paid.** Under **Paid by**, the first field shows who paid. To change it, pick another name in that field.

**Several people paid.** Under the payer there is an empty, greyed field, **"Add a person"**. Pick a name there to add them as a payer; a new empty field appears for the next one. The total is shared equally between the payers. If someone paid a different amount, type it in their amount field: the others share the rest. To share equally again, clear the amount. To take someone off, tap the **x** next to them. With one payer left, the expense is back to one payer who paid it all. The line under the payers says how much is paid, for example "£40.00 of £60.00 paid. £20.00 to go."

**Money back.** Money came back for an expense, for example a return or a cancelled booking? Open the expense and tap **"Refund"**. The amount is all that is left to refund; lower it for a partial refund. Pick the date, add a note if you like, and tap **"Save refund"**. The money goes back to the people who paid, in proportion. If someone else got it, tap **"Change who got it"**. The expense stays as it was. It shows **"Partly refunded: £20.00 of £60.00"** or **"Refunded"**, with its refunds under it. To change a refund, delete it and refund again. Deleting an expense also deletes its refunds; the confirm step says so.

## 5. Scan a receipt

A scan reads the items and prices from a photo of a receipt. You check the lines, and then say who had what.

To scan a receipt:

1. Tap **"Add expense"**, then **"Scan receipt"** at the top.
2. Choose one way to get the photos:
   - **"Take a photo"** opens your camera for one photo.
   - **"Photo or PDF"** picks photos you already took, or one PDF or screenshot of the receipt. You can choose several photos for a long receipt.
   - **"Scan with camera"** guides you down a long receipt. See below.
3. Wait while the app reads the receipt. Keep the screen open.
4. Check every line on the "Check the receipt" screen. Fix what is wrong.
5. Tap **"Save and choose who had what"**.

If the scan does not work, tap **"Enter the items by hand"**.

### A receipt as a PDF or a screenshot

Got the receipt as a PDF from the shop's app? Pick the file with **"Photo or PDF"**. The app reads the PDF's own text, so the lines are exact. It still shows them for you to check. A page that is only a picture of a receipt is read like a photo, and the review says so.

A long screenshot of a receipt in a shop's app works too. Pick it on its own. The app cuts it into parts and reads them in order.

The PDF is processed on your phone. Pick one PDF at a time, and not together with photos. A PDF can have up to 12 pages and 10 MB. A PDF with a password cannot be read.

### Where the receipt is read

By default the receipt is read by **"On-device OCR"**: the photos are processed on your phone.
The first scan downloads the reader once, about 21 MB. After that, scans work offline. Some old phones cannot run the reader. The app then says so, and you enter the items by hand, or use the External LLM if it is offered.

Some servers also offer **"External LLM"**, which is better with hard receipts. Then the photos are uploaded to the server to be read. On some servers they are also sent on to Anthropic's Claude API. When both are offered, the scan screen shows them as two buttons side by side. Turn on one or both: with both on, the receipt is read both ways and compared (see "Compare two readers" below). One of them is always on. One line under the buttons says what happens with your choice. You choose for each scan.

Keeping the photos with the expense is a separate choice: see "Keep the photos with the expense" below.

### The guided camera

Tap **"Scan with camera"**. There are two ways to capture: **Sweep** and **Photos**.

**Sweep** is the best way for a long receipt:

1. Lay the receipt flat in good light. Hold the phone over the top of it.
2. Tap **"Start"**.
3. Move the phone down the receipt steadily. You do not need to stop. The phone keeps the sharpest picture of each part as you go.
4. If the screen says **"A little slower"**, slow down. If it says **"Keep going"**, it lost track for a moment. Carry on: it still keeps pictures.
5. Tap **"Done"** at the end. The sweep also ends by itself when you move off the receipt. It ends too if you hold still at the bottom for a few seconds.

If your phone is too slow to follow a sweep, the camera says so and changes to Photos.

**Photos** takes one photo at a time, for a short receipt:

1. Hold the phone flat over the top of the receipt. The camera waits for a sharp, steady picture, measured against what your camera can do. A ring fills while it waits. If your hand is never quite still, it takes the sharpest picture of the last moments within about 3 seconds.
2. Move down. The next photo comes by itself when about a third of the last one is still in view. You do not need to stop.
3. The **"Take a photo now"** button always works. You can also turn off **"Take photos by themselves"**.
4. If the screen says **"Lost my place. Go back to the last line you see in the strip"**, move back up. Stop when the last line of the photo shown is in view again. The camera does not take photos while it is lost. If you stay there, it takes one after a few seconds and the reader places it by its lines.
5. Tap **"Done"** at the end of the receipt.

On **"Check the photos"**, retake a blurred photo, then tap **"Read the receipt"**.

If the camera gives a small picture, the screen asks you to hold the phone closer.

**"Details"** shows the numbers the camera works with. **"Copy numbers"** copies a short summary of them, with no picture and nothing from the receipt. Paste it into a message if someone helps you tune the camera. Nothing is sent by itself.

### Lines read twice

A long receipt is read from several pictures. Sometimes two pictures show the same part, and a few lines show up twice. The check screen marks such lines **"May be read twice"**. It says which lines look the same, and shows the printed total and item count now and without them.

- If the numbers agree without them, tap **"Remove the duplicates"**.
- If the numbers agree as it is, you may really have bought the same things twice. Keep them.
- Nothing is removed until you tap.

One item listed twice is never marked. That is often a real second purchase.

### Check the lines

The "Check the receipt" screen lists each line with its name and price. Lines the reader was not sure about are marked.

- To see where a line was read, tap **"Show where this line was read"**. A small picture of that spot on the receipt opens.
- To see the whole picture the reader used, tap **"See what the reader sees"**.
- The bar at the bottom says if the lines add up to the printed total. If not, fix a price, or use **"Add an adjustment line"**.

### Compare two readers

When the server reader is on, you can read the same receipt both ways. Turn on both **"On-device OCR"** and **"External LLM"** before you take the photo, or do it after one reading:

1. On the check screen, tap **"Compare with the external LLM"** or **"Compare with on-device OCR"**.
2. Before photos go to the server, the app asks. Tap **"Send the photos and compare"**.
3. Lines where the two readers differ are marked. For each one, choose **OCR**, **LLM**, **Keep**, or **Leave out**.
4. Tap **"Use this result"**.

A server reading counts as one more scan of the day for the group.

### Keep the photos with the expense

The check screen has one switch: **"Keep the photos with the expense"**. Kept photos are uploaded and stored on the server with the expense. Everyone in the group can view them later on the expense, under its photos, and with **"See the receipt picture"**. A member can remove them like any photo.

| Read | Default | What is kept |
|---|---|---|
| On-device OCR | On | The flattened picture the reader read, so everyone can see where each line came from. While it is on, two more switches show. **"Keep the whole receipt"** (off) keeps the part under the totals too; off leaves out the payment slip with card digits. **"Keep the original photos too"** (off) adds the photos as you took them. |
| External LLM | Off | The photos as you took them, one or several. |

The demo group keeps no photos, and says so in place of the switch.

## 6. Say who had what

<p align="center">
  <img src="../img/screens/07-receipt-assign.png" width="240" alt="Assigning receipt items to members">
</p>

After a scan, or after you enter the items by hand, you say who had each item.

1. On the "Assign items" screen, pick a name at the top. "I am choosing my items" is you.
2. Tap each item that person had. Tap again to remove them.
3. For an item shared unevenly, tap **"Set shares for"** that item. A member with 2 shares pays twice as much as 1.
4. To give everything left to everyone, tap **"Split the rest"**.
5. Tap **"Done"**.

Everyone can choose their own items on their own phone at the same time. Tax and tip are shared in proportion to the items.

The service charge is shared in proportion too, unless you choose otherwise. Under the service charge, on the scan review or the **Item** tab, pick one of three choices:

- **In proportion**: each person pays a part that matches what they had.
- **Equally**: everyone with an item pays the same part.
- **One person**: one member pays all of it, even with no item. Pick them from the list.

For example, Ana had 30.00 and Ben had 10.00, and the service charge is 4.00. In proportion, Ana pays 3.00 of it and Ben pays 1.00. Equally, they pay 2.00 each.

To change the choice later, edit the expense.

Until every item has someone, the expense shows **"Open receipt"** and does not count in the balances. To come back later, open the expense and tap **"Assign items"**.

## 7. Balances and settling up

<p align="center">
  <img src="../img/screens/01-group-home.png" width="240" alt="Group balances and the suggested transfers">
  <img src="../img/screens/08-pay.png" width="240" alt="The Pay screen with a PayPal link and an IBAN">
</p>

The **Balances** tab shows **"Your balance"**, the balance of each member, and **"Suggested transfers"**. The suggested transfers are the fewest payments that settle the whole group.

### Record a payment

1. Tap **"Settle up"**.
2. Check the **Payer** and the **Receiver**.
3. Check the **Amount to pay**. Change it to pay only part.
4. Tap **"Mark as paid"**, then **"Yes, record it"**.

The balances and the suggested transfers update at once. A part payment leaves a smaller transfer.

### Pay with a link

A member can save payment details: Monzo, Revolut, PayPal, Venmo, an IBAN, or other bank details.

1. On **Balances**, tap the person you pay, for example Ana. Tap **"Pay Ana"**, which shows the amount.
2. Tap **"Pay with"** a provider, for example **"Pay with PayPal"**. Your payment app opens with the amount filled in. For an IBAN, tap **"Copy IBAN"**.
3. Pay in your payment app, then come back.
4. Tap **"Mark as paid"**, then **"Yes, mark as paid"**.

Balance never touches the money. It only opens your payment app.

To save your own payment details, open **More**, then **Members**, then your name. Fill in **Payment details** and tap **"Save payment details"**. Everyone in the group can see them.

If someone changed the payment details of a person, the Pay screen warns you. Check the details with that person before you pay. The Pay screen also says who last changed the details, and when. To stop others from changing your details, lock them with an account ([section 14](#14-keep-the-group-safe)).

### Change a payment

Tap **"All payments"** on the Balances tab. Open a payment, then tap **"Edit"** or **"Delete"**.

## 8. Members

Open **More**, then **Members**.

| To | Do this |
|---|---|
| Add someone | Tap **"Add a member"**, enter the **Name** and the **Move in date**, and tap **"Add member"**. |
| Let someone move out | Open the member, set the **Last day** under "Move out", tap **"Review change"**, then **"Save change"**. |
| Let someone move back in | Open the member and use **"Move back in"**. |
| Hide someone for good | Open the member and tap **"Archive member"**. You can restore them later. |

Old bills do not change. Someone who moves out in May still shares the bills of March. A member who leaves keeps their balance until it is settled.

## 9. Recurring bills

<p align="center">
  <img src="../img/screens/12-recurring.png" width="240" alt="Recurring bills for a flat">
</p>

A recurring bill adds an expense by itself, for example rent every month.

1. Open **More**, then **"Recurring bills"**.
2. Tap **"New recurring bill"**.
3. Enter the **Description**, the **Amount**, and **Paid by**.
4. Under **How often**, choose **"Every week"**, **"Every month"**, or **"Every year"**. Set the **First date**.
5. Optional: set an **End date**, a split, or a saved preset. **Pro-rata** shares by the days each member lives there.
6. Tap **"Save recurring bill"**.

The bill uses the members who are active on each date. If the server was down, the missed runs are added when it is back.
To stop it for a while, tap **"Pause"**. Tap **"Resume"** to start it again. **"Delete"** stops it for good. Expenses it already added stay.

## 10. Categories, summaries, and budgets

<p align="center">
  <img src="../img/screens/06-summaries.png" width="240" alt="Spending by category">
  <img src="../img/screens/13-budget.png" width="240" alt="Monthly budget bars">
</p>

**Categories.** Every group has default categories. To add your own, open **More**, then **Categories**, and tap **"Add category"**. Give it a **Name** and an optional **Icon**. A category you archive stays on old expenses.

**Sub-categories.** A category can have sub-categories, one level deep. **Utilities** comes with **Water**, **Electricity**, **Gas**, **Internet**, **Council tax**, and **Phone**. **Transport** comes with **Fuel**, **Public transport**, and **Parking**. To add your own, tap **"Add a sub-category"** under any category on the Categories screen. You can also choose a **Parent category** when you add or edit one. An expense still has one category. In the expense form, tap **Category** to open the list of categories. Each sub-category sits under its parent. Tap a category or a sub-category to pick it. Type in **Search categories** to find one by name. A category that has sub-categories cannot become one. When you archive a category, its sub-categories leave the lists too, and old expenses keep them.

**Suggested categories.** As you type a description, the app picks a category. First it uses what your group chose before for the same description. Then it uses a built-in list of words, such as "Tesco", "Thames Water", "petrol", or "Netflix". When the words could mean two categories, it picks none. Once you choose a category yourself, it stays. Editing an expense never changes its category.

**Summaries.** The **Summaries** tab shows spending **By category**, **By month**, and **By member**. Pick a range at the top, such as **"This month"** or **"All time"**. A sub-category counts in its parent. Tap a category with **+** to see each sub-category. A line such as **"Other Utilities"** shows what was filed under the category itself. On the Expenses tab, filtering by a category also shows its sub-categories. The spreadsheet download has a **Sub-category** column after **Category**.

**Budgets.** On the Summaries tab, open **Budget** and tap **"Set a budget"**. Choose the whole group, a category, or a sub-category. Enter the **Amount per month**, and tap **"Save budget"**. A budget on a category covers its sub-categories. Choose **"This month"** or **"Last month"** to compare spending with the budget.

## 11. Currencies

The group has one currency, chosen when the group was made. All balances show in it.

To add a cost in another currency:

1. In the expense form, tap **Currency** and pick the currency.
2. The app shows the exchange rate of the expense date, and the amount in the group currency.
3. To use your own rate, tap **"Enter my own rate"**.

Offline, the app uses the last rate saved on your phone and marks it **"Provisional"**. After sync, the real rate replaces it, and the app tells you if balances changed.

You can also record a payment in another currency. In "Settle up", change the **Currency of the payment**.

## 12. Activity and undo

<p align="center">
  <img src="../img/screens/05-activity.png" width="240" alt="The activity log with undo">
</p>

The **Activity** tab shows who changed what, and when. Filter it by **Expenses**, **Settlements**, or **Edits**.

To undo a change, tap **"Undo"** on the entry, then **"Undo this change"**. The undo is a new entry. The history is never erased, so you can undo an undo.

If two people changed the same expense offline, the app shows both versions. Tap **"See both versions"**, then **"Keep this version"** on the one you want. No data is lost.

## 13. Offline and syncing

<p align="center">
  <img src="../img/screens/10-offline.png" width="240" alt="An expense saved offline, waiting to sync">
</p>

Balance keeps a full copy of the group on your phone. You can add and change expenses with no signal.

"Syncing" means your phone and the server swap the latest changes. When all is in step, the top shows no label. Otherwise a label shows the state:

| Label | Meaning |
|---|---|
| No label | Your phone and the server have the same changes. |
| **Syncing** | Changes are being sent or received. |
| **Offline** | No connection. Keep working. Changes save on this phone. |
| **3 waiting** | Three changes wait to be sent. They go when you are online. |
| **Cannot sync. Retry** | Something stopped the sync. Tap it to try again. Your data stays on this phone. |

Other phones see your changes within seconds of a sync.

When a new version of the app is ready, it says "A new version is ready." Tap **"Update now"**.

## 14. Keep the group safe

Open **More**, then **"Settings and privacy"**.

**Group PIN.** A PIN is an extra check. A new phone must enter it before it can open the group.
Tap **"Set PIN"** and enter 6 to 12 digits. The PIN does not encrypt your data. Anyone with the link and the PIN can open the group.

**New link.** Did the link reach someone who should not have it? Tap **"Get a new link"**, then **"Yes, get a new link"**.
The old link stops working at once, on every phone. Send the new link to the members. They open it, or paste it under **"Paste the new link"**.

### Lock your details with an account

Anyone with the link can change a member, unless that member is linked to an account. An account is optional. It has no email and no password. You sign in with a passkey on your phone or computer. This works only when the server offers accounts.

| To | Do this |
|---|---|
| Make an account | Open **More**, then **"Your account"**. Tap **"Create account with a passkey"**. Save the recovery code, then tap **"I saved it"**. |
| Lock your member | Open **More**, then **Members**, then your name. Under **Account**, tap **"Link to my account"**. |
| Join a group that has an admin | Open the claim link that an admin sent you. Sign in, then tap **"Claim this member"**. |
| Sign in on another device | Either device can show the code. On the signed-in device, open **"Your account"** and tap **"Show a code"**. Scan it with the new device. Or tap **"Show a code"** on the new device. Then scan it with the signed-in device under **"Scan a code"**. Check that the match code is the same on both, and tap **"Sign it in"**. Then add a passkey on the new device. |
| Use your recovery code | Open **"Your account"** and use **"Use your recovery code"**. You get a new code. |

The first member who links a group becomes its admin. An admin opens a free member and taps **"Make a claim link"**. The link works once, for 7 days. An admin cannot change or claim a member that is linked already.

Did someone lose their account? Open that member and tap **"Start a reset"**. Other linked members vote with **"Vote to reset"**. When more than half of them vote, the owner has 48 hours to cancel. With fewer than 2 other linked members, the reset ends after 7 days. A reset clears the payment details of the member. **"Show account activity"** under Members lists every link, claim link, admin change, and reset.

## 15. Move your data

<p align="center">
  <img src="../img/screens/11-export.png" width="240" alt="Export and import">
</p>

Open **More**, then **"Export and import"**. Every file is made on your phone.

| You want | Tap |
|---|---|
| A spreadsheet | **"Download expenses and payments"**, **"Download balances"**, or **"Download budgets"** (CSV) |
| A printable summary | **"Open the summary"**, then **"Print or save as PDF"** |
| A full copy | **"Download full copy"** (JSON). It has the whole history, but no photos and no group link. |
| To restore a full copy | **"Restore a group"**. It makes a new group with a new link. Photos are not restored. |

Restore makes a new group. On a server where only its operator creates groups, ask that person first.

### Import from Splitwise or Settle Up

1. Export your group from Splitwise ("Export as spreadsheet") or from Settle Up, as a CSV file.
2. In Balance, open **More**, then **"Import from another app"**.
3. Choose the file, match the members, and check the exchange rates.
4. Check what will be added. Nothing is saved until you tap **"Import"**.

To undo the whole import, open the **Activity** tab and tap **"Undo import"**.

## 16. Leave or delete a group

Open **More**, then **"Settings and privacy"**.

**Leave on this phone.** Tap **"Leave group on this device"**, then **"Leave and remove data"**. The group stays for the others. You can join again with the link. Changes that were not sent yet are lost.

**Delete for everyone.** Tap **"Delete group"**. Type the group name and tap **"Delete for everyone"**. This deletes all expenses, payments, photos, and history. It cannot be undone. Export the data first if you want a copy.

A group with no new entries for a long time is deleted by the server. By default that is 24 months. The app warns you first. Tap **"Keep group"** to keep it.

## 17. Install on your phone

Balance is a web app that you can add to your home screen. It then opens like an app and works with no network.

| Phone | Do this in the browser |
|---|---|
| iPhone (Safari) | Tap the Share button, then "Add to Home Screen". |
| Android (Chrome) | Open the menu, then "Install app" or "Add to Home screen". |

The browser menu names can differ a little between versions.

## Good to know

| Question | Answer |
|---|---|
| Do I need an account? | No. The link is the key. An account is optional. It only locks your name and payment details. It has no email and no password. |
| Who can see the group? | Everyone with the link (and the PIN, when there is one). The person who runs the server can read it too. |
| Is it encrypted? | The connection is. The group data is not end-to-end encrypted, because the server keeps it for syncing. |
| Are there ads or trackers? | No. The app loads no third-party script and sends no analytics. |
| Where do receipt photos go? | With "On-device OCR" they are processed on your phone. With "External LLM" they are uploaded to the server, and on some servers sent on to Anthropic's Claude API. Photos you keep with the expense are uploaded and stored on the server. |
| Who sees kept photos and payment details? | Everyone in the group. |
| Can I take my data out? | Yes, at any time, as CSV, PDF, or JSON. You can delete the group at any time too. |

The [privacy document](../06-privacy.md) lists exactly what is stored, where, and for how long.
