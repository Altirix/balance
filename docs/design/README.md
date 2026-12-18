<!-- Written by `pnpm design:docs` from docs/design/screens.json. Do not edit by hand. -->

# Board vs app

Each screen of the app next to its board on the design canvas, in light and dark.
The canvas is the source of truth: where the two differ, the app is the one to change.
The boards are in `docs/design/boards` and the app pictures in `docs/design/app`, each sorted into `<theme>/<mobile|desktop>/`. The app pictures are taken by e2e spec 49.
The common modules the screens are built from: [Shared parts](components.md).

## Refresh this page

```bash
pnpm design:docs                       # take new app pictures, then write this page
pnpm design:docs --shots <dir>         # use PNGs that spec 49 already wrote there
pnpm design:docs --page-only           # only rewrite this page, after a design map change
```

An app picture is only replaced when it changed by more than a few pixels.
A screen with no app picture is one that spec 49 does not reach yet.
Settings are under `docs` in `docs/design/review.config.json`.

## Most drift

Drift is the share of the board where the app differs by more than a pixel, both showing
the same data (`docs/design/fixture.json`). Accepted drift and its reasons: `docs/design/drift.json`.

| Screen | Theme | Drift |
| --- | --- | --- |
| [account-scan](#account-scan) | light | 32.9% |
| [add-expense-items-edit](#add-expense-items-edit) | dark | 29.5% |
| [scan-who](#scan-who) | dark | 29.3% |
| [settings-delete](#settings-delete) | light | 29.1% |
| [scan-who-add](#scan-who-add) | dark | 28.7% |
| [settings-leave](#settings-leave) | light | 26.3% |
| [expense-photos](#expense-photos) | dark | 25.8% |
| [settings-pin](#settings-pin) | light | 22.8% |
| [scan-desk](#scan-desk) | dark | 22.4% |
| [scan-desk-item](#scan-desk-item) | dark | 22.3% |
| [unlock](#unlock) | dark | 21.5% |
| [unlock](#unlock) | light | 21.3% |
| [settings-pin-set](#settings-pin-set) | light | 21% |
| [settings-pin](#settings-pin) | dark | 19% |
| [scan-desk-assign](#scan-desk-assign) | dark | 17.7% |
| [scan-scanned-clear](#scan-scanned-clear) | light | 17.5% |
| [settings-pin-set](#settings-pin-set) | dark | 17.5% |
| [deleted-item](#deleted-item) | dark | 17.1% |
| [scan-scanned-clear](#scan-scanned-clear) | dark | 16.6% |
| [account-device-code](#account-device-code) | dark | 16.5% |

## Screens

- [Landing](#landing) (5)
- [Balances](#balances) (7)
- [Add](#add) (16)
- [Settle](#settle) (9)
- [Expenses](#expenses) (19)
- [Edit](#edit) (7)
- [Activity](#activity) (4)
- [Summary](#summary) (7)
- [Payment](#payment) (3)
- [Expense](#expense) (7)
- [Member](#member) (7)
- [Assign](#assign) (2)
- [Summaries](#summaries) (1)
- [More](#more) (1)
- [Who](#who) (5)
- [Create](#create) (1)
- [Open](#open) (1)
- [Unlock](#unlock) (1)
- [Group](#group) (1)
- [Restore](#restore) (7)
- [Scan](#scan) (14)
- [Pay](#pay) (2)
- [Refund](#refund) (1)
- [Bill](#bill) (3)
- [Deleted](#deleted) (1)
- [Members](#members) (2)
- [Presets](#presets) (1)
- [Preset](#preset) (1)
- [Categories](#categories) (4)
- [Category](#category) (5)
- [Recurring](#recurring) (6)
- [Settings](#settings) (6)
- [Export](#export) (1)
- [Print](#print) (1)
- [Import](#import) (6)
- [Not](#not) (1)
- [Account](#account) (15)

## Landing

### landing

Route `/` · first visit: no group on this device · desktop board LandingDesktop

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/Landing.png" width="320" alt="Board Landing"></td><td><img src="app/light/mobile/landing.webp" width="320" alt="App, landing, light"></td><td>4.2%<br>accepted 13%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/LandingDark.png" width="320" alt="Board LandingDark"></td><td><img src="app/dark/mobile/landing.webp" width="320" alt="App, landing, dark"></td><td>5.2%<br>accepted 14%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### landing-returning

Route `/` · returning: groups on this device · desktop board LandingDesktopReturning

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/LandingReturning.png" width="320" alt="Board LandingReturning"></td><td><img src="app/light/mobile/landing-returning.webp" width="320" alt="App, landing-returning, light"></td><td>5.6%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/LandingReturningDark.png" width="320" alt="Board LandingReturningDark"></td><td><img src="app/dark/mobile/landing-returning.webp" width="320" alt="App, landing-returning, dark"></td><td>5.7%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### landing-closed

Route `/` · first visit, only the operator makes groups

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/LandingClosed.png" width="320" alt="Board LandingClosed"></td><td><img src="app/light/mobile/landing-closed.webp" width="320" alt="App, landing-closed, light"></td><td>4.8%<br>accepted 15%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/LandingClosedDark.png" width="320" alt="Board LandingClosedDark"></td><td><img src="app/dark/mobile/landing-closed.webp" width="320" alt="App, landing-closed, dark"></td><td>5.3%<br>accepted 16%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### landing-returning-closed

Route `/` · returning, only the operator makes groups

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/LandingReturningClosed.png" width="320" alt="Board LandingReturningClosed"></td><td><img src="app/light/mobile/landing-returning-closed.webp" width="320" alt="App, landing-returning-closed, light"></td><td>3.9%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/LandingReturningClosedDark.png" width="320" alt="Board LandingReturningClosedDark"></td><td><img src="app/dark/mobile/landing-returning-closed.webp" width="320" alt="App, landing-returning-closed, dark"></td><td>3.9%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### landing-returning-noname

Route `/` · returning, a group without a picked name

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/LandingReturningNoName.png" width="320" alt="Board LandingReturningNoName"></td><td><img src="app/light/mobile/landing-returning-noname.webp" width="320" alt="App, landing-returning-noname, light"></td><td>5.3%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/LandingReturningNoNameDark.png" width="320" alt="Board LandingReturningNoNameDark"></td><td><img src="app/dark/mobile/landing-returning-noname.webp" width="320" alt="App, landing-returning-noname, dark"></td><td>5.5%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

## Balances

### balances

Route `/group` · desktop board Desktop

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/Main.png" width="320" alt="Board Main"></td><td><img src="app/light/mobile/balances.webp" width="320" alt="App, balances, light"></td><td>2.8%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/BalancesDark.png" width="320" alt="Board BalancesDark"></td><td><img src="app/dark/mobile/balances.webp" width="320" alt="App, balances, dark"></td><td>3.1%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### balances-desktop

Route `/group` · a desktop window: tabs in the header, the side column

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/desktop/Desktop.png" width="320" alt="Board Desktop"></td><td><img src="app/light/desktop/balances-desktop.webp" width="320" alt="App, balances-desktop, light"></td><td>1.1%<br>accepted 4%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/desktop/DesktopDark.png" width="320" alt="Board DesktopDark"></td><td><img src="app/dark/desktop/balances-desktop.webp" width="320" alt="App, balances-desktop, dark"></td><td>1.1%<br>accepted 4%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### balances-owed

Route `/group` · the group owes you

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/BalancesOwed.png" width="320" alt="Board BalancesOwed"></td><td><img src="app/light/mobile/balances-owed.webp" width="320" alt="App, balances-owed, light"></td><td>3.2%<br>accepted 10%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/BalancesOwedDark.png" width="320" alt="Board BalancesOwedDark"></td><td><img src="app/dark/mobile/balances-owed.webp" width="320" alt="App, balances-owed, dark"></td><td>3.2%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### balances-square

Route `/group` · you are square, others are not

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/BalancesSquare.png" width="320" alt="Board BalancesSquare"></td><td><img src="app/light/mobile/balances-square.webp" width="320" alt="App, balances-square, light"></td><td>2.4%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/BalancesSquareDark.png" width="320" alt="Board BalancesSquareDark"></td><td><img src="app/dark/mobile/balances-square.webp" width="320" alt="App, balances-square, dark"></td><td>2.6%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### balances-empty

Route `/group` · a new group with no expenses

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/NewGroup.png" width="320" alt="Board NewGroup"></td><td><img src="app/light/mobile/balances-empty.webp" width="320" alt="App, balances-empty, light"></td><td>2.5%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/NewGroupDark.png" width="320" alt="Board NewGroupDark"></td><td><img src="app/dark/mobile/balances-empty.webp" width="320" alt="App, balances-empty, dark"></td><td>2.3%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### balances-settled

Route `/group` · everyone is square

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/Settled.png" width="320" alt="Board Settled"></td><td><img src="app/light/mobile/balances-settled.webp" width="320" alt="App, balances-settled, light"></td><td>3.2%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/SettledDark.png" width="320" alt="Board SettledDark"></td><td><img src="app/dark/mobile/balances-settled.webp" width="320" alt="App, balances-settled, dark"></td><td>3%<br>accepted 10%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### balances-long-names

Route `/group` · long names and large amounts

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/Stress.png" width="320" alt="Board Stress"></td><td><img src="app/light/mobile/balances-long-names.webp" width="320" alt="App, balances-long-names, light"></td><td>4.3%<br>accepted 11%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/StressDark.png" width="320" alt="Board StressDark"></td><td><img src="app/dark/mobile/balances-long-names.webp" width="320" alt="App, balances-long-names, dark"></td><td>4.5%<br>accepted 11%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

## Add

### add-expense-desktop

Route `/group/add` · a desktop window: Balances 40%, the form 60%

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/desktop/DesktopAddExpense.png" width="320" alt="Board DesktopAddExpense"></td><td><img src="app/light/desktop/add-expense-desktop.webp" width="320" alt="App, add-expense-desktop, light"></td><td>0.3%</td></tr>
<tr><th>Dark</th><td><img src="boards/dark/desktop/DesktopAddExpenseDark.png" width="320" alt="Board DesktopAddExpenseDark"></td><td><img src="app/dark/desktop/add-expense-desktop.webp" width="320" alt="App, add-expense-desktop, dark"></td><td>0.3%</td></tr>
</table>

### add-expense

Route `/group/add`

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AddExpense.png" width="320" alt="Board AddExpense"></td><td><img src="app/light/mobile/add-expense.webp" width="320" alt="App, add-expense, light"></td><td>10.4%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AddExpenseDark.png" width="320" alt="Board AddExpenseDark"></td><td><img src="app/dark/mobile/add-expense.webp" width="320" alt="App, add-expense, dark"></td><td>10.5%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### add-expense-shares

Route `/group/add` · an amount typed, the Shares tab

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AddExpenseShares.png" width="320" alt="Board AddExpenseShares"></td><td><img src="app/light/mobile/add-expense-shares.webp" width="320" alt="App, add-expense-shares, light"></td><td>2.5%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AddExpenseSharesDark.png" width="320" alt="Board AddExpenseSharesDark"></td><td><img src="app/dark/mobile/add-expense-shares.webp" width="320" alt="App, add-expense-shares, dark"></td><td>3.4%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### add-expense-more

Route `/group/add` · a preset saved and chosen, the Preset menu open

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AddExpenseMore.png" width="320" alt="Board AddExpenseMore"></td><td><img src="app/light/mobile/add-expense-more.webp" width="320" alt="App, add-expense-more, light"></td><td>1.8%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AddExpenseMoreDark.png" width="320" alt="Board AddExpenseMoreDark"></td><td><img src="app/dark/mobile/add-expense-more.webp" width="320" alt="App, add-expense-more, dark"></td><td>2%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### add-expense-payers

Route `/group/add` · a second payer added with the chips: Date on its own row, then the Paid by card

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AddExpensePayers.png" width="320" alt="Board AddExpensePayers"></td><td><img src="app/light/mobile/add-expense-payers.webp" width="320" alt="App, add-expense-payers, light"></td><td>2.8%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AddExpensePayersDark.png" width="320" alt="Board AddExpensePayersDark"></td><td><img src="app/dark/mobile/add-expense-payers.webp" width="320" alt="App, add-expense-payers, dark"></td><td>3.1%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### add-expense-rate-own

Route `/group/add` · another currency with an own rate

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AddExpenseRateOwn.png" width="320" alt="Board AddExpenseRateOwn"></td><td><img src="app/light/mobile/add-expense-rate-own.webp" width="320" alt="App, add-expense-rate-own, light"></td><td>3.2%<br>accepted 10%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AddExpenseRateOwnDark.png" width="320" alt="Board AddExpenseRateOwnDark"></td><td><img src="app/dark/mobile/add-expense-rate-own.webp" width="320" alt="App, add-expense-rate-own, dark"></td><td>3.3%<br>accepted 10%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### add-expense-date

Route `/group/add` · the form's Date sheet open

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AddExpenseDate.png" width="320" alt="Board AddExpenseDate"></td><td><img src="app/light/mobile/add-expense-date.webp" width="320" alt="App, add-expense-date, light"></td><td>10.2%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AddExpenseDateDark.png" width="320" alt="Board AddExpenseDateDark"></td><td><img src="app/dark/mobile/add-expense-date.webp" width="320" alt="App, add-expense-date, dark"></td><td>9.6%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### add-expense-items

Route `/group/add` · an amount typed, the Items tab with no items yet

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AddExpenseItemsNew.png" width="320" alt="Board AddExpenseItemsNew"></td><td><img src="app/light/mobile/add-expense-items.webp" width="320" alt="App, add-expense-items, light"></td><td>2.6%<br>accepted 10%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AddExpenseItemsNewDark.png" width="320" alt="Board AddExpenseItemsNewDark"></td><td><img src="app/dark/mobile/add-expense-items.webp" width="320" alt="App, add-expense-items, dark"></td><td>3.3%<br>accepted 10%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### add-expense-items-typing

Route `/group/add` · Add item on the Items tab: two items typed in, the third opened in its item sheet with its name typed

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AddExpenseItemsTyping.png" width="320" alt="Board AddExpenseItemsTyping"></td><td><img src="app/light/mobile/add-expense-items-typing.webp" width="320" alt="App, add-expense-items-typing, light"></td><td>0.8%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AddExpenseItemsTypingDark.png" width="320" alt="Board AddExpenseItemsTypingDark"></td><td><img src="app/dark/mobile/add-expense-items-typing.webp" width="320" alt="App, add-expense-items-typing, dark"></td><td>1%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### add-expense-items-edit

Route `/group/add` · Assign items: three items, tax and tip; Vinho verde opened in its item sheet

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ScanItemsSheet.png" width="320" alt="Board ScanItemsSheet"></td><td><img src="app/light/mobile/add-expense-items-edit.webp" width="320" alt="App, add-expense-items-edit, light"></td><td>12.6%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ScanItemsSheetDark.png" width="320" alt="Board ScanItemsSheetDark"></td><td><img src="app/dark/mobile/add-expense-items-edit.webp" width="320" alt="App, add-expense-items-edit, dark"></td><td>29.5%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### add-expense-items-tax

Route `/group/add` · Assign items: the tax charge sheet, Some items, Vinho verde ticked

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ScanItemsChargeSome.png" width="320" alt="Board ScanItemsChargeSome"></td><td><img src="app/light/mobile/add-expense-items-tax.webp" width="320" alt="App, add-expense-items-tax, light"></td><td>2.6%</td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ScanItemsChargeSomeDark.png" width="320" alt="Board ScanItemsChargeSomeDark"></td><td><img src="app/dark/mobile/add-expense-items-tax.webp" width="320" alt="App, add-expense-items-tax, dark"></td><td>2.7%</td></tr>
</table>

### add-expense-items-extras

Route `/group/add` · Assign items: the menu of Add tax, tip or charge, the tip already added

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AddExpenseItemsExtras.png" width="320" alt="Board AddExpenseItemsExtras"></td><td><img src="app/light/mobile/add-expense-items-extras.webp" width="320" alt="App, add-expense-items-extras, light"></td><td>2.2%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AddExpenseItemsExtrasDark.png" width="320" alt="Board AddExpenseItemsExtrasDark"></td><td><img src="app/dark/mobile/add-expense-items-extras.webp" width="320" alt="App, add-expense-items-extras, dark"></td><td>2.1%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### add-expense-items-charges

Route `/group/add` · Assign items: the service charge sheet, split equally; discount and tip added

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ScanItemsChargeService.png" width="320" alt="Board ScanItemsChargeService"></td><td><img src="app/light/mobile/add-expense-items-charges.webp" width="320" alt="App, add-expense-items-charges, light"></td><td>4.2%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ScanItemsChargeServiceDark.png" width="320" alt="Board ScanItemsChargeServiceDark"></td><td><img src="app/dark/mobile/add-expense-items-charges.webp" width="320" alt="App, add-expense-items-charges, dark"></td><td>4.2%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### add-expense-add-member

Route `/group/add` · one person taken out, Add a member open

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AddExpenseAddPerson.png" width="320" alt="Board AddExpenseAddPerson"></td><td><img src="app/light/mobile/add-expense-add-member.webp" width="320" alt="App, add-expense-add-member, light"></td><td>16%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AddExpenseAddPersonDark.png" width="320" alt="Board AddExpenseAddPersonDark"></td><td><img src="app/dark/mobile/add-expense-add-member.webp" width="320" alt="App, add-expense-add-member, dark"></td><td>1.9%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### add-expense-category

Route `/group/add` · the Category row of the Details card: the category sheet

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/CategoryPicker.png" width="320" alt="Board CategoryPicker"></td><td><img src="app/light/mobile/add-expense-category.webp" width="320" alt="App, add-expense-category, light"></td><td>2%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/CategoryPickerDark.png" width="320" alt="Board CategoryPickerDark"></td><td><img src="app/dark/mobile/add-expense-category.webp" width="320" alt="App, add-expense-category, dark"></td><td>2.1%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### add-expense-payer-invalid

Route `/group/add` · two payers, one amount that is not a number

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AddExpensePayerInvalid.png" width="320" alt="Board AddExpensePayerInvalid"></td><td><img src="app/light/mobile/add-expense-payer-invalid.webp" width="320" alt="App, add-expense-payer-invalid, light"></td><td>3%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AddExpensePayerInvalidDark.png" width="320" alt="Board AddExpensePayerInvalidDark"></td><td><img src="app/dark/mobile/add-expense-payer-invalid.webp" width="320" alt="App, add-expense-payer-invalid, dark"></td><td>3.2%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

## Settle

### settle-up-desktop

Route `/group/settle` · a desktop window: Balances 40%, Settle up 60%

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/desktop/DesktopSettleUp.png" width="320" alt="Board DesktopSettleUp"></td><td><img src="app/light/desktop/settle-up-desktop.webp" width="320" alt="App, settle-up-desktop, light"></td><td>0.1%</td></tr>
<tr><th>Dark</th><td><img src="boards/dark/desktop/DesktopSettleUpDark.png" width="320" alt="Board DesktopSettleUpDark"></td><td><img src="app/dark/desktop/settle-up-desktop.webp" width="320" alt="App, settle-up-desktop, dark"></td><td>0.1%</td></tr>
</table>

### settle-up

Route `/group/settle`

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/SettleUp.png" width="320" alt="Board SettleUp"></td><td><img src="app/light/mobile/settle-up.webp" width="320" alt="App, settle-up, light"></td><td>2.4%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/SettleUpDark.png" width="320" alt="Board SettleUpDark"></td><td><img src="app/dark/mobile/settle-up.webp" width="320" alt="App, settle-up, dark"></td><td>2.7%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### settle-up-partial

Route `/group/settle` · less than the transfer typed: a part payment

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/SettleUpPartial.png" width="320" alt="Board SettleUpPartial"></td><td><img src="app/light/mobile/settle-up-partial.webp" width="320" alt="App, settle-up-partial, light"></td><td>2.7%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/SettleUpPartialDark.png" width="320" alt="Board SettleUpPartialDark"></td><td><img src="app/dark/mobile/settle-up-partial.webp" width="320" alt="App, settle-up-partial, dark"></td><td>3.3%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### settle-up-over

Route `/group/settle` · more than owed typed: the amber line

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/SettleUpOver.png" width="320" alt="Board SettleUpOver"></td><td><img src="app/light/mobile/settle-up-over.webp" width="320" alt="App, settle-up-over, light"></td><td>3.4%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/SettleUpOverDark.png" width="320" alt="Board SettleUpOverDark"></td><td><img src="app/dark/mobile/settle-up-over.webp" width="320" alt="App, settle-up-over, dark"></td><td>3.5%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### settle-up-over-confirm

Route `/group/settle` · Mark as paid on more than owed: the sheet

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/SettleUpOverConfirm.png" width="320" alt="Board SettleUpOverConfirm"></td><td><img src="app/light/mobile/settle-up-over-confirm.webp" width="320" alt="App, settle-up-over-confirm, light"></td><td>1.3%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/SettleUpOverConfirmDark.png" width="320" alt="Board SettleUpOverConfirmDark"></td><td><img src="app/dark/mobile/settle-up-over-confirm.webp" width="320" alt="App, settle-up-over-confirm, dark"></td><td>1.5%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### settle-up-currency

Route `/group/settle` · paid in another currency: the rate card

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/SettleUpCurrency.png" width="320" alt="Board SettleUpCurrency"></td><td><img src="app/light/mobile/settle-up-currency.webp" width="320" alt="App, settle-up-currency, light"></td><td>2.8%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/SettleUpCurrencyDark.png" width="320" alt="Board SettleUpCurrencyDark"></td><td><img src="app/dark/mobile/settle-up-currency.webp" width="320" alt="App, settle-up-currency, dark"></td><td>2.6%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### settle-up-photo

Route `/group/settle` · a photo picked for the payment

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/SettleUpPhoto.png" width="320" alt="Board SettleUpPhoto"></td><td><img src="app/light/mobile/settle-up-photo.webp" width="320" alt="App, settle-up-photo, light"></td><td>13.7%<br>accepted 16%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/SettleUpPhotoDark.png" width="320" alt="Board SettleUpPhotoDark"></td><td><img src="app/dark/mobile/settle-up-photo.webp" width="320" alt="App, settle-up-photo, dark"></td><td>13.8%<br>accepted 15%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### settle-up-no-amount

Route `/group/settle` · 0.00 typed: Mark as paid is off

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/SettleUpNoAmount.png" width="320" alt="Board SettleUpNoAmount"></td><td><img src="app/light/mobile/settle-up-no-amount.webp" width="320" alt="App, settle-up-no-amount, light"></td><td>1.8%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/SettleUpNoAmountDark.png" width="320" alt="Board SettleUpNoAmountDark"></td><td><img src="app/dark/mobile/settle-up-no-amount.webp" width="320" alt="App, settle-up-no-amount, dark"></td><td>2.1%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### settle-up-pick

Route `/group/settle` · 1 of N tapped: Choose a payment

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/SettleUpPick.png" width="320" alt="Board SettleUpPick"></td><td><img src="app/light/mobile/settle-up-pick.webp" width="320" alt="App, settle-up-pick, light"></td><td>2.4%<br>accepted 15%:<br><em>7.2% locally; CI scores it 14.9% since PR 216 (the pick step stays mounted while hidden). Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/SettleUpPickDark.png" width="320" alt="Board SettleUpPickDark"></td><td><img src="app/dark/mobile/settle-up-pick.webp" width="320" alt="App, settle-up-pick, dark"></td><td>2.5%<br>accepted 15%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

## Expenses

### expenses-desktop

Route `/expenses/:expenseId` · a desktop window: the list, the expense on the right

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/desktop/DesktopExpenses.png" width="320" alt="Board DesktopExpenses"></td><td><img src="app/light/desktop/expenses-desktop.webp" width="320" alt="App, expenses-desktop, light"></td><td>3.3%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/desktop/DesktopExpensesDark.png" width="320" alt="Board DesktopExpensesDark"></td><td><img src="app/dark/desktop/expenses-desktop.webp" width="320" alt="App, expenses-desktop, dark"></td><td>3.5%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### expenses

Route `/expenses`

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/Expenses.png" width="320" alt="Board Expenses"></td><td><img src="app/light/mobile/expenses.webp" width="320" alt="App, expenses, light"></td><td>3.3%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ExpensesDark.png" width="320" alt="Board ExpensesDark"></td><td><img src="app/dark/mobile/expenses.webp" width="320" alt="App, expenses, dark"></td><td>3.2%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### expenses-waiting

Route `/expenses` · offline, one expense waiting to sync

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ExpensesWaiting.png" width="320" alt="Board ExpensesWaiting"></td><td><img src="app/light/mobile/expenses-waiting.webp" width="320" alt="App, expenses-waiting, light"></td><td>1.5%<br>accepted 6%:<br><em>Pill wording: the app says "Offline, 1 waiting" in grey, the board "1 not sent" in red (HeaderNotices). Not picked yet.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ExpensesWaitingDark.png" width="320" alt="Board ExpensesWaitingDark"></td><td><img src="app/dark/mobile/expenses-waiting.webp" width="320" alt="App, expenses-waiting, dark"></td><td>1.8%<br>accepted 6%:<br><em>Pill wording: the app says "Offline, 1 waiting" in grey, the board "1 not sent" in red (HeaderNotices). Not picked yet.</em></td></tr>
</table>

### expenses-search-open

Route `/expenses` · the search field has focus

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ExpensesSearchOpen.png" width="320" alt="Board ExpensesSearchOpen"></td><td><img src="app/light/mobile/expenses-search-open.webp" width="320" alt="App, expenses-search-open, light"></td><td>4.2%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ExpensesSearchOpenDark.png" width="320" alt="Board ExpensesSearchOpenDark"></td><td><img src="app/dark/mobile/expenses-search-open.webp" width="320" alt="App, expenses-search-open, dark"></td><td>4.1%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### expenses-search-filtered

Route `/expenses` · operators typed, shown as chips

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ExpensesSearchFiltered.png" width="320" alt="Board ExpensesSearchFiltered"></td><td><img src="app/light/mobile/expenses-search-filtered.webp" width="320" alt="App, expenses-search-filtered, light"></td><td>4.2%<br>accepted 4%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ExpensesSearchFilteredDark.png" width="320" alt="Board ExpensesSearchFilteredDark"></td><td><img src="app/dark/mobile/expenses-search-filtered.webp" width="320" alt="App, expenses-search-filtered, dark"></td><td>4.4%<br>accepted 4%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### expenses-payments

Route `/expenses` · searched for is:payment: every payment, from All payments or View payments

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ExpensesPayments.png" width="320" alt="Board ExpensesPayments"></td><td><img src="app/light/mobile/expenses-payments.webp" width="320" alt="App, expenses-payments, light"></td><td></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ExpensesPaymentsDark.png" width="320" alt="Board ExpensesPaymentsDark"></td><td><img src="app/dark/mobile/expenses-payments.webp" width="320" alt="App, expenses-payments, dark"></td><td></td></tr>
</table>

### expenses-filter-category

Route `/expenses` · the Category sheet, a category ticked

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ExpensesFilterCategory.png" width="320" alt="Board ExpensesFilterCategory"></td><td><img src="app/light/mobile/expenses-filter-category.webp" width="320" alt="App, expenses-filter-category, light"></td><td>7.2%</td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ExpensesFilterCategoryDark.png" width="320" alt="Board ExpensesFilterCategoryDark"></td><td><img src="app/dark/mobile/expenses-filter-category.webp" width="320" alt="App, expenses-filter-category, dark"></td><td>5.9%</td></tr>
</table>

### expenses-date-picker

Route `/expenses` · the Date sheet, a range picked

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ExpensesDatePicker.png" width="320" alt="Board ExpensesDatePicker"></td><td><img src="app/light/mobile/expenses-date-picker.webp" width="320" alt="App, expenses-date-picker, light"></td><td>6.6%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ExpensesDatePickerDark.png" width="320" alt="Board ExpensesDatePickerDark"></td><td><img src="app/dark/mobile/expenses-date-picker.webp" width="320" alt="App, expenses-date-picker, dark"></td><td>7.1%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### expenses-date-picker-day

Route `/expenses` · the Date sheet in Day mode, today picked

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ExpensesDatePickerDay.png" width="320" alt="Board ExpensesDatePickerDay"></td><td><img src="app/light/mobile/expenses-date-picker-day.webp" width="320" alt="App, expenses-date-picker-day, light"></td><td>5.9%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ExpensesDatePickerDayDark.png" width="320" alt="Board ExpensesDatePickerDayDark"></td><td><img src="app/dark/mobile/expenses-date-picker-day.webp" width="320" alt="App, expenses-date-picker-day, dark"></td><td>6.3%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### expenses-date-picker-after

Route `/expenses` · the Date sheet in After mode, the days after shaded

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ExpensesDatePickerAfter.png" width="320" alt="Board ExpensesDatePickerAfter"></td><td><img src="app/light/mobile/expenses-date-picker-after.webp" width="320" alt="App, expenses-date-picker-after, light"></td><td>6.1%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ExpensesDatePickerAfterDark.png" width="320" alt="Board ExpensesDatePickerAfterDark"></td><td><img src="app/dark/mobile/expenses-date-picker-after.webp" width="320" alt="App, expenses-date-picker-after, dark"></td><td>6.7%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### expenses-date-picker-half

Route `/expenses` · the Date sheet, only the first day of a range tapped

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ExpensesDatePickerHalf.png" width="320" alt="Board ExpensesDatePickerHalf"></td><td><img src="app/light/mobile/expenses-date-picker-half.webp" width="320" alt="App, expenses-date-picker-half, light"></td><td>6.5%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ExpensesDatePickerHalfDark.png" width="320" alt="Board ExpensesDatePickerHalfDark"></td><td><img src="app/dark/mobile/expenses-date-picker-half.webp" width="320" alt="App, expenses-date-picker-half, dark"></td><td>6.9%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### expenses-date-picker-months

Route `/expenses` · the Date sheet, a range that starts in the month before

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ExpensesDatePickerMonths.png" width="320" alt="Board ExpensesDatePickerMonths"></td><td><img src="app/light/mobile/expenses-date-picker-months.webp" width="320" alt="App, expenses-date-picker-months, light"></td><td>6.1%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ExpensesDatePickerMonthsDark.png" width="320" alt="Board ExpensesDatePickerMonthsDark"></td><td><img src="app/dark/mobile/expenses-date-picker-months.webp" width="320" alt="App, expenses-date-picker-months, dark"></td><td>6.6%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### expenses-date-picker-none

Route `/expenses` · the Date sheet, a range with no expenses

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ExpensesDatePickerNone.png" width="320" alt="Board ExpensesDatePickerNone"></td><td><img src="app/light/mobile/expenses-date-picker-none.webp" width="320" alt="App, expenses-date-picker-none, light"></td><td>6.7%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ExpensesDatePickerNoneDark.png" width="320" alt="Board ExpensesDatePickerNoneDark"></td><td><img src="app/dark/mobile/expenses-date-picker-none.webp" width="320" alt="App, expenses-date-picker-none, dark"></td><td>7.2%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### expenses-filter-paid-by

Route `/expenses` · the Paid by sheet, me and one other ticked

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ExpensesFilterPaidBy.png" width="320" alt="Board ExpensesFilterPaidBy"></td><td><img src="app/light/mobile/expenses-filter-paid-by.webp" width="320" alt="App, expenses-filter-paid-by, light"></td><td>8.5%</td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ExpensesFilterPaidByDark.png" width="320" alt="Board ExpensesFilterPaidByDark"></td><td><img src="app/dark/mobile/expenses-filter-paid-by.webp" width="320" alt="App, expenses-filter-paid-by, dark"></td><td>7.1%</td></tr>
</table>

### expenses-search-suggest

Route `/expenses` · a phrase that looks like a filter

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/SearchB.png" width="320" alt="Board SearchB"></td><td><img src="app/light/mobile/expenses-search-suggest.webp" width="320" alt="App, expenses-search-suggest, light"></td><td>9.4%<br>accepted 4%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/SearchBDark.png" width="320" alt="Board SearchBDark"></td><td><img src="app/dark/mobile/expenses-search-suggest.webp" width="320" alt="App, expenses-search-suggest, dark"></td><td>8.3%<br>accepted 4%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### expenses-search-mistakes

Route `/expenses` · a name the group lacks and a missing bracket

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ExpensesSearchMistakes.png" width="320" alt="Board ExpensesSearchMistakes"></td><td><img src="app/light/mobile/expenses-search-mistakes.webp" width="320" alt="App, expenses-search-mistakes, light"></td><td>1.8%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ExpensesSearchMistakesDark.png" width="320" alt="Board ExpensesSearchMistakesDark"></td><td><img src="app/dark/mobile/expenses-search-mistakes.webp" width="320" alt="App, expenses-search-mistakes, dark"></td><td>2.1%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### expenses-no-results

Route `/expenses` · plain filters that match nothing

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ExpensesNoResults.png" width="320" alt="Board ExpensesNoResults"></td><td><img src="app/light/mobile/expenses-no-results.webp" width="320" alt="App, expenses-no-results, light"></td><td>4%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ExpensesNoResultsDark.png" width="320" alt="Board ExpensesNoResultsDark"></td><td><img src="app/dark/mobile/expenses-no-results.webp" width="320" alt="App, expenses-no-results, dark"></td><td>4.2%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### expenses-empty

Route `/expenses` · a group with no expenses yet

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ExpensesEmpty.png" width="320" alt="Board ExpensesEmpty"></td><td><img src="app/light/mobile/expenses-empty.webp" width="320" alt="App, expenses-empty, light"></td><td>2.5%</td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ExpensesEmptyDark.png" width="320" alt="Board ExpensesEmptyDark"></td><td><img src="app/dark/mobile/expenses-empty.webp" width="320" alt="App, expenses-empty, dark"></td><td>2.5%</td></tr>
</table>

### expenses-estimate

Route `/expenses` · runs of recurring bills, the newest Energy run an estimate

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ExpensesEstimate.png" width="320" alt="Board ExpensesEstimate"></td><td><img src="app/light/mobile/expenses-estimate.webp" width="320" alt="App, expenses-estimate, light"></td><td>3.1%<br>accepted 12%:<br><em>Board drawn from the app on 17 Dec and 0.2-0.6% from it locally; CI scores this pair about 8-10% higher and its pictures cannot be fetched from the cloud box to see why. Not reviewed yet.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ExpensesEstimateDark.png" width="320" alt="Board ExpensesEstimateDark"></td><td><img src="app/dark/mobile/expenses-estimate.webp" width="320" alt="App, expenses-estimate, dark"></td><td>3.9%<br>accepted 11%:<br><em>Board drawn from the app on 17 Dec and 0.2-0.6% from it locally; CI scores this pair about 8-10% higher and its pictures cannot be fetched from the cloud box to see why. Not reviewed yet.</em></td></tr>
</table>

## Edit

### edit-expense-desktop

Route `/expenses/:expenseId/edit` · a desktop window: the Expenses list 40%, the form 60%

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/desktop/DesktopEditExpense.png" width="320" alt="Board DesktopEditExpense"></td><td><img src="app/light/desktop/edit-expense-desktop.webp" width="320" alt="App, edit-expense-desktop, light"></td><td>0.1%</td></tr>
<tr><th>Dark</th><td><img src="boards/dark/desktop/DesktopEditExpenseDark.png" width="320" alt="Board DesktopEditExpenseDark"></td><td><img src="app/dark/desktop/edit-expense-desktop.webp" width="320" alt="App, edit-expense-desktop, dark"></td><td>0.1%</td></tr>
</table>

### edit-expense

Route `/expenses/:expenseId/edit`

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/EditExpense.png" width="320" alt="Board EditExpense"></td><td><img src="app/light/mobile/edit-expense.webp" width="320" alt="App, edit-expense, light"></td><td>2.7%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/EditExpenseDark.png" width="320" alt="Board EditExpenseDark"></td><td><img src="app/dark/mobile/edit-expense.webp" width="320" alt="App, edit-expense, dark"></td><td>2.8%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### edit-expense-fix-errors

Route `/expenses/:expenseId/edit` · Save changes with an empty description

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/EditExpenseFixErrors.png" width="320" alt="Board EditExpenseFixErrors"></td><td><img src="app/light/mobile/edit-expense-fix-errors.webp" width="320" alt="App, edit-expense-fix-errors, light"></td><td>2%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/EditExpenseFixErrorsDark.png" width="320" alt="Board EditExpenseFixErrorsDark"></td><td><img src="app/dark/mobile/edit-expense-fix-errors.webp" width="320" alt="App, edit-expense-fix-errors, dark"></td><td>2.2%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### edit-expense-payers-many

Route `/expenses/:expenseId/edit` · a big group: three chips, then All N members…

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/EditExpensePayersMany.png" width="320" alt="Board EditExpensePayersMany"></td><td><img src="app/light/mobile/edit-expense-payers-many.webp" width="320" alt="App, edit-expense-payers-many, light"></td><td>11.6%<br>accepted 16%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/EditExpensePayersManyDark.png" width="320" alt="Board EditExpensePayersManyDark"></td><td><img src="app/dark/mobile/edit-expense-payers-many.webp" width="320" alt="App, edit-expense-payers-many, dark"></td><td>11.7%<br>accepted 14%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### edit-expense-payers-sheet

Route `/expenses/:expenseId/edit` · All N members… open: pick several payers

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/EditExpensePayersSheet.png" width="320" alt="Board EditExpensePayersSheet"></td><td><img src="app/light/mobile/edit-expense-payers-sheet.webp" width="320" alt="App, edit-expense-payers-sheet, light"></td><td>2.9%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/EditExpensePayersSheetDark.png" width="320" alt="Board EditExpensePayersSheetDark"></td><td><img src="app/dark/mobile/edit-expense-payers-sheet.webp" width="320" alt="App, edit-expense-payers-sheet, dark"></td><td>3.1%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### edit-expense-payer-left

Route `/expenses/:expenseId/edit` · the payer left before the expense date

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/EditExpensePayerLeft.png" width="320" alt="Board EditExpensePayerLeft"></td><td><img src="app/light/mobile/edit-expense-payer-left.webp" width="320" alt="App, edit-expense-payer-left, light"></td><td>2.8%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/EditExpensePayerLeftDark.png" width="320" alt="Board EditExpensePayerLeftDark"></td><td><img src="app/dark/mobile/edit-expense-payer-left.webp" width="320" alt="App, edit-expense-payer-left, dark"></td><td>2.9%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### edit-expense-delete

Route `/expenses/:expenseId/edit` · the trash in the header: the delete sheet over the form

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/EditExpenseDelete.png" width="320" alt="Board EditExpenseDelete"></td><td><img src="app/light/mobile/edit-expense-delete.webp" width="320" alt="App, edit-expense-delete, light"></td><td>1.4%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/EditExpenseDeleteDark.png" width="320" alt="Board EditExpenseDeleteDark"></td><td><img src="app/dark/mobile/edit-expense-delete.webp" width="320" alt="App, edit-expense-delete, dark"></td><td>1.6%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

## Activity

### activity-desktop

Route `/activity` · a desktop window: the newest change in the side column

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/desktop/DesktopActivity.png" width="320" alt="Board DesktopActivity"></td><td><img src="app/light/desktop/activity-desktop.webp" width="320" alt="App, activity-desktop, light"></td><td>2.9%</td></tr>
<tr><th>Dark</th><td><img src="boards/dark/desktop/DesktopActivityDark.png" width="320" alt="Board DesktopActivityDark"></td><td><img src="app/dark/desktop/activity-desktop.webp" width="320" alt="App, activity-desktop, dark"></td><td>2.9%</td></tr>
</table>

### activity

Route `/activity`

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/Activity.png" width="320" alt="Board Activity"></td><td><img src="app/light/mobile/activity.webp" width="320" alt="App, activity, light"></td><td>2.1%<br>accepted 5%:<br><em>CI scores it 4.0-4.1% since the Expenses-style Activity rows (PR 212), on main too, against the 3% default (+1 tolerance); the dark pair is listed at 5. Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ActivityDark.png" width="320" alt="Board ActivityDark"></td><td><img src="app/dark/mobile/activity.webp" width="320" alt="App, activity, dark"></td><td>2.4%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### activity-undo

Route `/activity` · an edited expense with its change panel open

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ActivityUndo.png" width="320" alt="Board ActivityUndo"></td><td><img src="app/light/mobile/activity-undo.webp" width="320" alt="App, activity-undo, light"></td><td>3.4%<br>accepted 10%:<br><em>Board drawn from the app on 17 Dec and 0.3% from it locally; CI scores the light pair 9.1% (dark stays under 3%). The CI picture could not be fetched to see why.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ActivityUndoDark.png" width="320" alt="Board ActivityUndoDark"></td><td><img src="app/dark/mobile/activity-undo.webp" width="320" alt="App, activity-undo, dark"></td><td>3.6%<br>accepted 10%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### activity-empty

Route `/activity` · a filter with no entries (Payments)

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ActivityEmpty.png" width="320" alt="Board ActivityEmpty"></td><td><img src="app/light/mobile/activity-empty.webp" width="320" alt="App, activity-empty, light"></td><td>4.7%</td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ActivityEmptyDark.png" width="320" alt="Board ActivityEmptyDark"></td><td><img src="app/dark/mobile/activity-empty.webp" width="320" alt="App, activity-empty, dark"></td><td>4.8%</td></tr>
</table>

## Summary

### summary-desktop

Route `/summaries` · a desktop window: By category and By member in the side column

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/desktop/DesktopSummary.png" width="320" alt="Board DesktopSummary"></td><td><img src="app/light/desktop/summary-desktop.webp" width="320" alt="App, summary-desktop, light"></td><td>6%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/desktop/DesktopSummaryDark.png" width="320" alt="Board DesktopSummaryDark"></td><td><img src="app/dark/desktop/summary-desktop.webp" width="320" alt="App, summary-desktop, dark"></td><td>6%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### summary-year

Route `/summaries` · This year picked: months as bars

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/SummaryYear.png" width="320" alt="Board SummaryYear"></td><td><img src="app/light/mobile/summary-year.webp" width="320" alt="App, summary-year, light"></td><td>4.3%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/SummaryYearDark.png" width="320" alt="Board SummaryYearDark"></td><td><img src="app/dark/mobile/summary-year.webp" width="320" alt="App, summary-year, dark"></td><td>4.3%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### summary-month-opened

Route `/summaries` · a month opened from By month

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/SummaryMonthOpened.png" width="320" alt="Board SummaryMonthOpened"></td><td><img src="app/light/mobile/summary-month-opened.webp" width="320" alt="App, summary-month-opened, light"></td><td>4.8%<br>accepted 10%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/SummaryMonthOpenedDark.png" width="320" alt="Board SummaryMonthOpenedDark"></td><td><img src="app/dark/mobile/summary-month-opened.webp" width="320" alt="App, summary-month-opened, dark"></td><td>4.9%<br>accepted 10%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### summary-week-opened

Route `/summaries` · a week opened from the Week column

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/SummaryWeekOpened.png" width="320" alt="Board SummaryWeekOpened"></td><td><img src="app/light/mobile/summary-week-opened.webp" width="320" alt="App, summary-week-opened, light"></td><td>4.4%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/SummaryWeekOpenedDark.png" width="320" alt="Board SummaryWeekOpenedDark"></td><td><img src="app/dark/mobile/summary-week-opened.webp" width="320" alt="App, summary-week-opened, dark"></td><td>4.5%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### summary-day-opened

Route `/summaries` · a day opened from the day grid

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/SummaryDayOpened.png" width="320" alt="Board SummaryDayOpened"></td><td><img src="app/light/mobile/summary-day-opened.webp" width="320" alt="App, summary-day-opened, light"></td><td>4.3%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/SummaryDayOpenedDark.png" width="320" alt="Board SummaryDayOpenedDark"></td><td><img src="app/dark/mobile/summary-day-opened.webp" width="320" alt="App, summary-day-opened, dark"></td><td>4.7%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### summary-custom

Route `/summaries` · Custom picked: From and To

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/SummaryCustom.png" width="320" alt="Board SummaryCustom"></td><td><img src="app/light/mobile/summary-custom.webp" width="320" alt="App, summary-custom, light"></td><td>3.2%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/SummaryCustomDark.png" width="320" alt="Board SummaryCustomDark"></td><td><img src="app/dark/mobile/summary-custom.webp" width="320" alt="App, summary-custom, dark"></td><td>3.4%<br>accepted 10%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### summary-empty

Route `/summaries` · no expenses in the period

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/SummaryEmpty.png" width="320" alt="Board SummaryEmpty"></td><td><img src="app/light/mobile/summary-empty.webp" width="320" alt="App, summary-empty, light"></td><td>3.7%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/SummaryEmptyDark.png" width="320" alt="Board SummaryEmptyDark"></td><td><img src="app/dark/mobile/summary-empty.webp" width="320" alt="App, summary-empty, dark"></td><td>3.7%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

## Payment

### payment

Route `/group` · one payment, laid out like Edit expense: amount, From, To, Date, photos, Save changes

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/PaymentDetail.png" width="320" alt="Board PaymentDetail"></td><td><img src="app/light/mobile/payment.webp" width="320" alt="App, payment, light"></td><td></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/PaymentDetailDark.png" width="320" alt="Board PaymentDetailDark"></td><td><img src="app/dark/mobile/payment.webp" width="320" alt="App, payment, dark"></td><td></td></tr>
</table>

### payment-delete

Route `/group` · the trash in the header: the delete sheet over the payment

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/PaymentDelete.png" width="320" alt="Board PaymentDelete"></td><td><img src="app/light/mobile/payment-delete.webp" width="320" alt="App, payment-delete, light"></td><td></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/PaymentDeleteDark.png" width="320" alt="Board PaymentDeleteDark"></td><td><img src="app/dark/mobile/payment-delete.webp" width="320" alt="App, payment-delete, dark"></td><td></td></tr>
</table>

### payment-desktop

Route `/expenses/payments/:paymentId` · a desktop window: the Expenses list, a payment open on the right

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/desktop/DesktopPayment.png" width="320" alt="Board DesktopPayment"></td><td><img src="app/light/desktop/payment-desktop.webp" width="320" alt="App, payment-desktop, light"></td><td></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/desktop/DesktopPaymentDark.png" width="320" alt="Board DesktopPaymentDark"></td><td><img src="app/dark/desktop/payment-desktop.webp" width="320" alt="App, payment-desktop, dark"></td><td></td></tr>
</table>

## Expense

### expense-detail-delete

Route `/expenses/:expenseId` · Delete at the foot: the delete sheet over the detail

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ExpenseDetailDelete.png" width="320" alt="Board ExpenseDetailDelete"></td><td><img src="app/light/mobile/expense-detail-delete.webp" width="320" alt="App, expense-detail-delete, light"></td><td>1.3%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ExpenseDetailDeleteDark.png" width="320" alt="Board ExpenseDetailDeleteDark"></td><td><img src="app/dark/mobile/expense-detail-delete.webp" width="320" alt="App, expense-detail-delete, dark"></td><td>1.6%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### expense-detail

Route `/expenses/:expenseId`

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ExpenseDetail.png" width="320" alt="Board ExpenseDetail"></td><td><img src="app/light/mobile/expense-detail.webp" width="320" alt="App, expense-detail, light"></td><td>3.5%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ExpenseDetailDark.png" width="320" alt="Board ExpenseDetailDark"></td><td><img src="app/dark/mobile/expense-detail.webp" width="320" alt="App, expense-detail, dark"></td><td>3.4%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### expense-detail-photos

Route `/expenses/:expenseId` · two saved photos before the + tile

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ExpenseDetailPhotos.png" width="320" alt="Board ExpenseDetailPhotos"></td><td><img src="app/light/mobile/expense-detail-photos.webp" width="320" alt="App, expense-detail-photos, light"></td><td>4.8%<br>accepted 10%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ExpenseDetailPhotosDark.png" width="320" alt="Board ExpenseDetailPhotosDark"></td><td><img src="app/dark/mobile/expense-detail-photos.webp" width="320" alt="App, expense-detail-photos, dark"></td><td>5.2%<br>accepted 10%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### expense-detail-files

Route `/expenses/:expenseId` · a bill PDF next to a photo: first page with a PDF tag, title Photos · Files

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ExpenseDetailFiles.png" width="320" alt="Board ExpenseDetailFiles"></td><td><img src="app/light/mobile/expense-detail-files.webp" width="320" alt="App, expense-detail-files, light"></td><td>5%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ExpenseDetailFilesDark.png" width="320" alt="Board ExpenseDetailFilesDark"></td><td><img src="app/dark/mobile/expense-detail-files.webp" width="320" alt="App, expense-detail-files, dark"></td><td>5.7%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### expense-photos-pdf

Route `/expenses/:expenseId` · the Photos sheet on a bill PDF: Page 1 of 3, Download PDF in place of Retake

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ExpensePhotosPdf.png" width="320" alt="Board ExpensePhotosPdf"></td><td><img src="app/light/mobile/expense-photos-pdf.webp" width="320" alt="App, expense-photos-pdf, light"></td><td>1.9%</td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ExpensePhotosPdfDark.png" width="320" alt="Board ExpensePhotosPdfDark"></td><td><img src="app/dark/mobile/expense-photos-pdf.webp" width="320" alt="App, expense-photos-pdf, dark"></td><td>7.1%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### expense-photos

Route `/expenses/:expenseId` · a thumbnail tapped: the Photos sheet

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ExpensePhotos.png" width="320" alt="Board ExpensePhotos"></td><td><img src="app/light/mobile/expense-photos.webp" width="320" alt="App, expense-photos, light"></td><td>10.1%<br>accepted 11%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ExpensePhotosDark.png" width="320" alt="Board ExpensePhotosDark"></td><td><img src="app/dark/mobile/expense-photos.webp" width="320" alt="App, expense-photos, dark"></td><td>25.8%<br>accepted 26%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### expense-detail-estimate

Route `/expenses/:expenseId` · a run that counts an estimate

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ExpenseDetailEstimate.png" width="320" alt="Board ExpenseDetailEstimate"></td><td><img src="app/light/mobile/expense-detail-estimate.webp" width="320" alt="App, expense-detail-estimate, light"></td><td>4.1%<br>accepted 15%:<br><em>Board drawn from the app on 17 Dec and 0.2-0.6% from it locally; CI scores this pair about 8-10% higher and its pictures cannot be fetched from the cloud box to see why. Not reviewed yet.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ExpenseDetailEstimateDark.png" width="320" alt="Board ExpenseDetailEstimateDark"></td><td><img src="app/dark/mobile/expense-detail-estimate.webp" width="320" alt="App, expense-detail-estimate, dark"></td><td>4.3%<br>accepted 15%:<br><em>Board drawn from the app on 17 Dec and 0.2-0.6% from it locally; CI scores this pair about 8-10% higher and its pictures cannot be fetched from the cloud box to see why. Not reviewed yet.</em></td></tr>
</table>

## Member

### member

Route `/group/member/:memberId` · two transfers with the member, one of them yours

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/PersonSeveral.png" width="320" alt="Board PersonSeveral"></td><td><img src="app/light/mobile/member.webp" width="320" alt="App, member, light"></td><td>1.7%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><em>No board</em></td><td><img src="app/dark/mobile/member.webp" width="320" alt="App, member, dark"></td><td></td></tr>
</table>

### member-detail

Route `/more/members` · a member opened (Ben)

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/MemberDetail.png" width="320" alt="Board MemberDetail"></td><td><img src="app/light/mobile/member-detail.webp" width="320" alt="App, member-detail, light"></td><td>2.7%<br>accepted 10%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/MemberDetailDark.png" width="320" alt="Board MemberDetailDark"></td><td><img src="app/dark/mobile/member-detail.webp" width="320" alt="App, member-detail, dark"></td><td>2.4%<br>accepted 10%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### member-payment-pick

Route `/more/members` · Ana opened, Add a payment detail: pick the kind

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/MemberPaymentPick.png" width="320" alt="Board MemberPaymentPick"></td><td><img src="app/light/mobile/member-payment-pick.webp" width="320" alt="App, member-payment-pick, light"></td><td>1.8%</td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/MemberPaymentPickDark.png" width="320" alt="Board MemberPaymentPickDark"></td><td><img src="app/dark/mobile/member-payment-pick.webp" width="320" alt="App, member-payment-pick, dark"></td><td>2.3%</td></tr>
</table>

### member-payment-value

Route `/more/members` · Ana opened, Monzo picked, called Food shop, Use for Food

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/MemberPaymentValue.png" width="320" alt="Board MemberPaymentValue"></td><td><img src="app/light/mobile/member-payment-value.webp" width="320" alt="App, member-payment-value, light"></td><td>1.3%<br>accepted 4%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/MemberPaymentValueDark.png" width="320" alt="Board MemberPaymentValueDark"></td><td><img src="app/dark/mobile/member-payment-value.webp" width="320" alt="App, member-payment-value, dark"></td><td>1.8%<br>accepted 4%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### member-payment-uk-bank

Route `/more/members` · Ana opened, UK bank account called Bills, pasted, Use for Utilities

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/MemberPaymentUkBank.png" width="320" alt="Board MemberPaymentUkBank"></td><td><img src="app/light/mobile/member-payment-uk-bank.webp" width="320" alt="App, member-payment-uk-bank, light"></td><td>2.7%</td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/MemberPaymentUkBankDark.png" width="320" alt="Board MemberPaymentUkBankDark"></td><td><img src="app/dark/mobile/member-payment-uk-bank.webp" width="320" alt="App, member-payment-uk-bank, dark"></td><td>3.2%</td></tr>
</table>

### member-payments-many

Route `/more/members` · Ben opened after saving the fixture's payment details

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/MemberPaymentsMany.png" width="320" alt="Board MemberPaymentsMany"></td><td><img src="app/light/mobile/member-payments-many.webp" width="320" alt="App, member-payments-many, light"></td><td>2.3%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/MemberPaymentsManyDark.png" width="320" alt="Board MemberPaymentsManyDark"></td><td><img src="app/dark/mobile/member-payments-many.webp" width="320" alt="App, member-payments-many, dark"></td><td>2.1%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### member-account

Route `/more/members` · a member opened, on a server with accounts: you are linked and the admin, Ben is not linked

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/MemberAccount.png" width="320" alt="Board MemberAccount"></td><td><img src="app/light/mobile/member-account.webp" width="320" alt="App, member-account, light"></td><td>2.7%<br>accepted 10%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/MemberAccountDark.png" width="320" alt="Board MemberAccountDark"></td><td><img src="app/dark/mobile/member-account.webp" width="320" alt="App, member-account, dark"></td><td>2.3%<br>accepted 10%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

## Assign

### assign-items

Route `/expenses/:expenseId/assign` · a saved receipt given out again: two items with no one yet

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/Scan.png" width="320" alt="Board Scan"></td><td><img src="app/light/mobile/assign-items.webp" width="320" alt="App, assign-items, light"></td><td>5.8%<br>accepted 13%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ScanDark.png" width="320" alt="Board ScanDark"></td><td><img src="app/dark/mobile/assign-items.webp" width="320" alt="App, assign-items, dark"></td><td>6.1%<br>accepted 13%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### assign-items-shares

Route `/expenses/:expenseId/assign` · uneven shares for one item

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ScanShares.png" width="320" alt="Board ScanShares"></td><td><img src="app/light/mobile/assign-items-shares.webp" width="320" alt="App, assign-items-shares, light"></td><td>5.2%<br>accepted 13%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ScanSharesDark.png" width="320" alt="Board ScanSharesDark"></td><td><img src="app/dark/mobile/assign-items-shares.webp" width="320" alt="App, assign-items-shares, dark"></td><td>5.2%<br>accepted 14%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

## Summaries

### summaries

Route `/summaries`

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/Summaries.png" width="320" alt="Board Summaries"></td><td><img src="app/light/mobile/summaries.webp" width="320" alt="App, summaries, light"></td><td>4.9%<br>accepted 11%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/SummariesDark.png" width="320" alt="Board SummariesDark"></td><td><img src="app/dark/mobile/summaries.webp" width="320" alt="App, summaries, dark"></td><td>5%<br>accepted 11%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

## More

### more

Route `/more`

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/More.png" width="320" alt="Board More"></td><td><img src="app/light/mobile/more.webp" width="320" alt="App, more, light"></td><td>2.4%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/MoreDark.png" width="320" alt="Board MoreDark"></td><td><img src="app/dark/mobile/more.webp" width="320" alt="App, more, dark"></td><td>2.4%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

## Who

### who-are-you

Route `/who`

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/Join.png" width="320" alt="Board Join"></td><td><img src="app/light/mobile/who-are-you.webp" width="320" alt="App, who-are-you, light"></td><td>0.9%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/JoinDark.png" width="320" alt="Board JoinDark"></td><td><img src="app/dark/mobile/who-are-you.webp" width="320" alt="App, who-are-you, dark"></td><td>1.1%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### who-are-you-add-me

Route `/who` · adding yourself

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/JoinAddMe.png" width="320" alt="Board JoinAddMe"></td><td><img src="app/light/mobile/who-are-you-add-me.webp" width="320" alt="App, who-are-you-add-me, light"></td><td>1.4%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/JoinAddMeDark.png" width="320" alt="Board JoinAddMeDark"></td><td><img src="app/dark/mobile/who-are-you-add-me.webp" width="320" alt="App, who-are-you-add-me, dark"></td><td>1.6%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### who-are-you-name-taken

Route `/who` · the typed name is taken

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/JoinAddMeError.png" width="320" alt="Board JoinAddMeError"></td><td><img src="app/light/mobile/who-are-you-name-taken.webp" width="320" alt="App, who-are-you-name-taken, light"></td><td>2.3%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/JoinAddMeErrorDark.png" width="320" alt="Board JoinAddMeErrorDark"></td><td><img src="app/dark/mobile/who-are-you-name-taken.webp" width="320" alt="App, who-are-you-name-taken, dark"></td><td>2.4%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### who-are-you-no-match

Route `/who` · search found no one (more than 12 members)

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/JoinNoMatch.png" width="320" alt="Board JoinNoMatch"></td><td><img src="app/light/mobile/who-are-you-no-match.webp" width="320" alt="App, who-are-you-no-match, light"></td><td>0.9%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/JoinNoMatchDark.png" width="320" alt="Board JoinNoMatchDark"></td><td><img src="app/dark/mobile/who-are-you-no-match.webp" width="320" alt="App, who-are-you-no-match, dark"></td><td>1.2%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### who-are-you-from-settings

Route `/who` · opened from More to switch

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/JoinFromSettings.png" width="320" alt="Board JoinFromSettings"></td><td><img src="app/light/mobile/who-are-you-from-settings.webp" width="320" alt="App, who-are-you-from-settings, light"></td><td>0.9%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/JoinFromSettingsDark.png" width="320" alt="Board JoinFromSettingsDark"></td><td><img src="app/dark/mobile/who-are-you-from-settings.webp" width="320" alt="App, who-are-you-from-settings, dark"></td><td>1.2%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

## Create

### create-group

Route `/new`

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/CreateGroup.png" width="320" alt="Board CreateGroup"></td><td><img src="app/light/mobile/create-group.webp" width="320" alt="App, create-group, light"></td><td>13.9%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/CreateGroupDark.png" width="320" alt="Board CreateGroupDark"></td><td><img src="app/dark/mobile/create-group.webp" width="320" alt="App, create-group, dark"></td><td>13.8%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

## Open

### open-link

Route `/g` · the wait while the group is fetched; the board also draws both failures, which the app shows one at a time

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/OpenLink.png" width="320" alt="Board OpenLink"></td><td><img src="app/light/mobile/open-link.webp" width="320" alt="App, open-link, light"></td><td>0.2%</td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/OpenLinkDark.png" width="320" alt="Board OpenLinkDark"></td><td><img src="app/dark/mobile/open-link.webp" width="320" alt="App, open-link, dark"></td><td>0.2%</td></tr>
</table>

## Unlock

### unlock

Route `/unlock`

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/Unlock.png" width="320" alt="Board Unlock"></td><td><img src="app/light/mobile/unlock.webp" width="320" alt="App, unlock, light"></td><td>21.3%</td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/UnlockDark.png" width="320" alt="Board UnlockDark"></td><td><img src="app/dark/mobile/unlock.webp" width="320" alt="App, unlock, dark"></td><td>21.5%</td></tr>
</table>

## Group

### group-deleted

Route `/deleted`

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/GroupDeleted.png" width="320" alt="Board GroupDeleted"></td><td><img src="app/light/mobile/group-deleted.webp" width="320" alt="App, group-deleted, light"></td><td>2.6%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/GroupDeletedDark.png" width="320" alt="Board GroupDeletedDark"></td><td><img src="app/dark/mobile/group-deleted.webp" width="320" alt="App, group-deleted, dark"></td><td>2.9%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

## Restore

### restore

Route `/import` · from the start page: makes a new group

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/Restore.png" width="320" alt="Board Restore"></td><td><img src="app/light/mobile/restore.webp" width="320" alt="App, restore, light"></td><td>3.4%<br>accepted 8%:<br><em>Board redrawn from the app on the fixture (PR 181) and scores 0.4% locally with the board fonts. CI draws the app with the runner's own fonts, which moves the text.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/RestoreDark.png" width="320" alt="Board RestoreDark"></td><td><img src="app/dark/mobile/restore.webp" width="320" alt="App, restore, dark"></td><td>3.6%<br>accepted 8%:<br><em>Board redrawn from the app on the fixture (PR 181) and scores 0.4% locally with the board fonts. CI draws the app with the runner's own fonts, which moves the text.</em></td></tr>
</table>

### restore-preview

Route `/import` · a checked file, before the new group is made

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/RestorePreview.png" width="320" alt="Board RestorePreview"></td><td><img src="app/light/mobile/restore-preview.webp" width="320" alt="App, restore-preview, light"></td><td>2.8%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/RestorePreviewDark.png" width="320" alt="Board RestorePreviewDark"></td><td><img src="app/dark/mobile/restore-preview.webp" width="320" alt="App, restore-preview, dark"></td><td>3.2%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### restore-into

Route `/more/restore` · Your data › Restore a backup: pick a file

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/RestoreInto.png" width="320" alt="Board RestoreInto"></td><td><img src="app/light/mobile/restore-into.webp" width="320" alt="App, restore-into, light"></td><td>0.1%<br>accepted 10%:<br><em>Board drawn from the app on 17 Dec (PR 222) and 0.1% from it locally with the board fonts. CI draws the app with the runner's own fonts, which moves the text.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/RestoreIntoDark.png" width="320" alt="Board RestoreIntoDark"></td><td><img src="app/dark/mobile/restore-into.webp" width="320" alt="App, restore-into, dark"></td><td>0%<br>accepted 10%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### restore-into-members

Route `/more/restore` · step 1: match the members

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/RestoreIntoMembers.png" width="320" alt="Board RestoreIntoMembers"></td><td><img src="app/light/mobile/restore-into-members.webp" width="320" alt="App, restore-into-members, light"></td><td>0.1%<br>accepted 6%:<br><em>Board drawn from the app on 17 Dec (PR 222) and 0.1% from it locally with the board fonts. CI draws the app with the runner's own fonts, which moves the text.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/RestoreIntoMembersDark.png" width="320" alt="Board RestoreIntoMembersDark"></td><td><img src="app/dark/mobile/restore-into-members.webp" width="320" alt="App, restore-into-members, dark"></td><td>0.1%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### restore-into-check

Route `/more/restore` · step 2: what the file holds, what it replaces here and the balances after

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/RestoreIntoCheck.png" width="320" alt="Board RestoreIntoCheck"></td><td><img src="app/light/mobile/restore-into-check.webp" width="320" alt="App, restore-into-check, light"></td><td>0.1%<br>accepted 8%:<br><em>Board drawn from the app on 17 Dec (PR 222) and 0.1% from it locally with the board fonts. CI draws the app with the runner's own fonts, which moves the text.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/RestoreIntoCheckDark.png" width="320" alt="Board RestoreIntoCheckDark"></td><td><img src="app/dark/mobile/restore-into-check.webp" width="320" alt="App, restore-into-check, dark"></td><td>0%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### restore-into-confirm

Route `/more/restore` · the red confirm sheet

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/RestoreIntoConfirm.png" width="320" alt="Board RestoreIntoConfirm"></td><td><img src="app/light/mobile/restore-into-confirm.webp" width="320" alt="App, restore-into-confirm, light"></td><td>0.1%<br>accepted 9%:<br><em>Board redrawn from the app on 18 Dec (PR 233, sheet over step 2) and 0.1% from it locally with the board fonts. CI draws the app with the runner's own fonts, which moves the text.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/RestoreIntoConfirmDark.png" width="320" alt="Board RestoreIntoConfirmDark"></td><td><img src="app/dark/mobile/restore-into-confirm.webp" width="320" alt="App, restore-into-confirm, dark"></td><td>0.2%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### restore-into-done

Route `/more/restore` · the restore went out

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/RestoreIntoDone.png" width="320" alt="Board RestoreIntoDone"></td><td><img src="app/light/mobile/restore-into-done.webp" width="320" alt="App, restore-into-done, light"></td><td>0.3%</td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/RestoreIntoDoneDark.png" width="320" alt="Board RestoreIntoDoneDark"></td><td><img src="app/dark/mobile/restore-into-done.webp" width="320" alt="App, restore-into-done, dark"></td><td>0.3%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

## Scan

### scan-receipt

Route `/group/scan`

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ScanReceipt.png" width="320" alt="Board ScanReceipt"></td><td><img src="app/light/mobile/scan-receipt.webp" width="320" alt="App, scan-receipt, light"></td><td>14%<br>accepted 16%:<br><em>Built to the board (PR 202). Spec 49 holds the reader's download bar at Reader 14 of 21 MB (the board shows 13); CI scores about 20.6 (13 locally). The icon rows keep the shared part's look: no dividers, sub lines in Inter, card at the page's 24px inset.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ScanReceiptDark.png" width="320" alt="Board ScanReceiptDark"></td><td><img src="app/dark/mobile/scan-receipt.webp" width="320" alt="App, scan-receipt, dark"></td><td>14.1%<br>accepted 16%:<br><em>Built to the board (PR 202). Spec 49 holds the reader's download bar at Reader 14 of 21 MB (the board shows 13); CI scores about 20.6 (13 locally). The icon rows keep the shared part's look: no dividers, sub lines in Inter, card at the page's 24px inset.</em></td></tr>
</table>

### scan-scanned

Route `/group/scan` · Scanned receipt read from two drawn photos: Latte, Croissant ×3, Club Sandwich, a delivery fee and a tax of 2.07

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ScanItemsList.png" width="320" alt="Board ScanItemsList"></td><td><img src="app/light/mobile/scan-scanned.webp" width="320" alt="App, scan-scanned, light"></td><td>3.5%<br>accepted 13%:<br><em>Board redrawn from the app on the fixture receipt (PR 202): 0.2% locally, 12.8% in CI, where the real reader's photo strips come out differently, the same in two CI runs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ScanItemsListDark.png" width="320" alt="Board ScanItemsListDark"></td><td><img src="app/dark/mobile/scan-scanned.webp" width="320" alt="App, scan-scanned, dark"></td><td>3.8%<br>accepted 13%:<br><em>Board redrawn from the app on the fixture receipt (PR 202): 0.2% locally, 12.8% in CI, where the real reader's photo strips come out differently, the same in two CI runs.</em></td></tr>
</table>

### scan-scanned-clear

Route `/group/scan` · Clear all asks first

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ScanItemsClear.png" width="320" alt="Board ScanItemsClear"></td><td><img src="app/light/mobile/scan-scanned-clear.webp" width="320" alt="App, scan-scanned-clear, light"></td><td>17.5%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ScanItemsClearDark.png" width="320" alt="Board ScanItemsClearDark"></td><td><img src="app/dark/mobile/scan-scanned-clear.webp" width="320" alt="App, scan-scanned-clear, dark"></td><td>16.6%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### scan-desk

Route `/group/scan` · Scanned receipt on a desktop window: the list in a wider page

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/desktop/ScanItemsDesk.png" width="320" alt="Board ScanItemsDesk"></td><td><img src="app/light/desktop/scan-desk.webp" width="320" alt="App, scan-desk, light"></td><td>14.1%<br>accepted 15%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs. Read from drawn photos by the real reader: the score moved by up to 3.2 points between two CI runs (receipt pane and photo strips), so the limit sits in the middle of both runs until the shot waits for a steady pane.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/desktop/ScanItemsDeskDark.png" width="320" alt="Board ScanItemsDeskDark"></td><td><img src="app/dark/desktop/scan-desk.webp" width="320" alt="App, scan-desk, dark"></td><td>22.4%<br>accepted 24%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs. Read from drawn photos by the real reader: the score moved by up to 3.2 points between two CI runs (receipt pane and photo strips), so the limit sits in the middle of both runs until the shot waits for a steady pane.</em></td></tr>
</table>

### scan-desk-item

Route `/group/scan` · An item open on a desktop window: a column beside the list, not a sheet

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/desktop/ScanItemsDeskItem.png" width="320" alt="Board ScanItemsDeskItem"></td><td><img src="app/light/desktop/scan-desk-item.webp" width="320" alt="App, scan-desk-item, light"></td><td>12.2%<br>accepted 17%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs. Read from drawn photos by the real reader: the score moved by up to 3.2 points between two CI runs (receipt pane and photo strips), so the limit sits in the middle of both runs until the shot waits for a steady pane.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/desktop/ScanItemsDeskItemDark.png" width="320" alt="Board ScanItemsDeskItemDark"></td><td><img src="app/dark/desktop/scan-desk-item.webp" width="320" alt="App, scan-desk-item, dark"></td><td>22.3%<br>accepted 25%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs. Read from drawn photos by the real reader: the score moved by up to 3.2 points between two CI runs (receipt pane and photo strips), so the limit sits in the middle of both runs until the shot waits for a steady pane.</em></td></tr>
</table>

### scan-form

Route `/group/scan` · Use these items: Add expense on Items, as the last step of the scan

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ScanItemsForm.png" width="320" alt="Board ScanItemsForm"></td><td><img src="app/light/mobile/scan-form.webp" width="320" alt="App, scan-form, light"></td><td>2.3%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ScanItemsFormDark.png" width="320" alt="Board ScanItemsFormDark"></td><td><img src="app/dark/mobile/scan-form.webp" width="320" alt="App, scan-form, dark"></td><td>2.4%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### scan-form-kept

Route `/group/scan` · The form step after a reload: its edits are kept

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ScanItemsKept.png" width="320" alt="Board ScanItemsKept"></td><td><img src="app/light/mobile/scan-form-kept.webp" width="320" alt="App, scan-form-kept, light"></td><td>2.3%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ScanItemsKeptDark.png" width="320" alt="Board ScanItemsKeptDark"></td><td><img src="app/dark/mobile/scan-form-kept.webp" width="320" alt="App, scan-form-kept, dark"></td><td>2.4%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### scan-assign

Route `/group/scan` · Assign items from the scan form: Latte to you, Croissant ×3 to you and Ben

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ScanItemsAssign.png" width="320" alt="Board ScanItemsAssign"></td><td><img src="app/light/mobile/scan-assign.webp" width="320" alt="App, scan-assign, light"></td><td>2.2%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ScanItemsAssignDark.png" width="320" alt="Board ScanItemsAssignDark"></td><td><img src="app/dark/mobile/scan-assign.webp" width="320" alt="App, scan-assign, dark"></td><td>2.2%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### scan-desk-assign

Route `/group/scan` · Assign items on a desktop window: the open item beside the list, the receipt on the right

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/desktop/ScanItemsDeskAssign.png" width="320" alt="Board ScanItemsDeskAssign"></td><td><img src="app/light/desktop/scan-desk-assign.webp" width="320" alt="App, scan-desk-assign, light"></td><td>10.5%<br>accepted 13%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/desktop/ScanItemsDeskAssignDark.png" width="320" alt="Board ScanItemsDeskAssignDark"></td><td><img src="app/dark/desktop/scan-desk-assign.webp" width="320" alt="App, scan-desk-assign, dark"></td><td>17.7%<br>accepted 20%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### scan-who

Route `/group/scan` · Croissant's item sheet scrolled to Who had it: Ana and Ben, − n + each

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ScanItemsWho.png" width="320" alt="Board ScanItemsWho"></td><td><img src="app/light/mobile/scan-who.webp" width="320" alt="App, scan-who, light"></td><td>12.2%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ScanItemsWhoDark.png" width="320" alt="Board ScanItemsWhoDark"></td><td><img src="app/dark/mobile/scan-who.webp" width="320" alt="App, scan-who, dark"></td><td>29.3%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### scan-who-add

Route `/group/scan` · Club Sandwich, nobody yet: Add a person tapped, a chip per person

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ScanItemsWhoAdd.png" width="320" alt="Board ScanItemsWhoAdd"></td><td><img src="app/light/mobile/scan-who-add.webp" width="320" alt="App, scan-who-add, light"></td><td>11.8%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ScanItemsWhoAddDark.png" width="320" alt="Board ScanItemsWhoAddDark"></td><td><img src="app/dark/mobile/scan-who-add.webp" width="320" alt="App, scan-who-add, dark"></td><td>28.7%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### scan-who-preset

Route `/group/scan` · Club Sandwich shared by a preset: everyone has − n +, the preset named on the label

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ScanItemsPreset.png" width="320" alt="Board ScanItemsPreset"></td><td><img src="app/light/mobile/scan-who-preset.webp" width="320" alt="App, scan-who-preset, light"></td><td>2%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ScanItemsPresetDark.png" width="320" alt="Board ScanItemsPresetDark"></td><td><img src="app/dark/mobile/scan-who-preset.webp" width="320" alt="App, scan-who-preset, dark"></td><td>2.3%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### scan-who-big

Route `/group/scan` · A bigger group: Add a person shows three chips and All N members…

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ScanItemsBigAdd.png" width="320" alt="Board ScanItemsBigAdd"></td><td><img src="app/light/mobile/scan-who-big.webp" width="320" alt="App, scan-who-big, light"></td><td>1.9%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ScanItemsBigAddDark.png" width="320" alt="Board ScanItemsBigAddDark"></td><td><img src="app/dark/mobile/scan-who-big.webp" width="320" alt="App, scan-who-big, dark"></td><td>2.2%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### scan-who-big-sheet

Route `/group/scan` · All N members… opened: everyone who did not have the item, worded for the item

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ScanItemsBigSheet.png" width="320" alt="Board ScanItemsBigSheet"></td><td><img src="app/light/mobile/scan-who-big-sheet.webp" width="320" alt="App, scan-who-big-sheet, light"></td><td>4.3%<br>accepted 5%:<br><em>Same layout and data as the board. The score moves between 2.3 and 5.6 across CI runs: the sheet search field is shot with or without its focus ring, and the sheet slide-in sometimes has not settled.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ScanItemsBigSheetDark.png" width="320" alt="Board ScanItemsBigSheetDark"></td><td><img src="app/dark/mobile/scan-who-big-sheet.webp" width="320" alt="App, scan-who-big-sheet, dark"></td><td>4.5%<br>accepted 5%:<br><em>Same layout and data as the board. The score moves between 2.3 and 5.6 across CI runs: the sheet search field is shot with or without its focus ring, and the sheet slide-in sometimes has not settled.</em></td></tr>
</table>

## Pay

### pay

Route `/group/pay` · Ben's Revolut, PayPal, two UK accounts (Food, Use for Food) and IBAN; Food suggested for Groceries

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/Pay.png" width="320" alt="Board Pay"></td><td><img src="app/light/mobile/pay.webp" width="320" alt="App, pay, light"></td><td>3.4%<br>accepted 12%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/PayDark.png" width="320" alt="Board PayDark"></td><td><img src="app/dark/mobile/pay.webp" width="320" alt="App, pay, dark"></td><td>3.1%<br>accepted 12%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### pay-copy-sheet

Route `/group/pay` · Ben's Food account opened

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/PayCopySheet.png" width="320" alt="Board PayCopySheet"></td><td><img src="app/light/mobile/pay-copy-sheet.webp" width="320" alt="App, pay-copy-sheet, light"></td><td>1.1%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/PayCopySheetDark.png" width="320" alt="Board PayCopySheetDark"></td><td><img src="app/dark/mobile/pay-copy-sheet.webp" width="320" alt="App, pay-copy-sheet, dark"></td><td>1.7%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

## Refund

### refund

Route `/expenses/:expenseId/refund`

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/Refund.png" width="320" alt="Board Refund"></td><td><img src="app/light/mobile/refund.webp" width="320" alt="App, refund, light"></td><td>11.4%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/RefundDark.png" width="320" alt="Board RefundDark"></td><td><img src="app/dark/mobile/refund.webp" width="320" alt="App, refund, dark"></td><td>2.1%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

## Bill

### bill-check

Route `/expenses/:expenseId/bill` · a bill PDF read, its lines add up, the estimate replaced

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/BillCheck.png" width="320" alt="Board BillCheck"></td><td><img src="app/light/mobile/bill-check.webp" width="320" alt="App, bill-check, light"></td><td>2.8%<br>accepted 13%:<br><em>2.4% locally; CI scores it 12.7% since PR 216. Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/BillCheckDark.png" width="320" alt="Board BillCheckDark"></td><td><img src="app/dark/mobile/bill-check.webp" width="320" alt="App, bill-check, dark"></td><td>3%<br>accepted 13%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### bill-check-differs

Route `/expenses/:expenseId/bill` · a fixed line no longer adds up: Save off, Save anyway

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/BillCheckDiffers.png" width="320" alt="Board BillCheckDiffers"></td><td><img src="app/light/mobile/bill-check-differs.webp" width="320" alt="App, bill-check-differs, light"></td><td>3.5%<br>accepted 11%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/BillCheckDiffersDark.png" width="320" alt="Board BillCheckDiffersDark"></td><td><img src="app/dark/mobile/bill-check-differs.webp" width="320" alt="App, bill-check-differs, dark"></td><td>3.7%<br>accepted 11%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### bill-check-line

Route `/expenses/:expenseId/bill` · fix a line sheet

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/BillCheckLine.png" width="320" alt="Board BillCheckLine"></td><td><img src="app/light/mobile/bill-check-line.webp" width="320" alt="App, bill-check-line, light"></td><td>1.3%</td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/BillCheckLineDark.png" width="320" alt="Board BillCheckLineDark"></td><td><img src="app/dark/mobile/bill-check-line.webp" width="320" alt="App, bill-check-line, dark"></td><td>1.7%</td></tr>
</table>

## Deleted

### deleted-item

Route `/activity/deleted/:entityId`

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/DeletedItem.png" width="320" alt="Board DeletedItem"></td><td><img src="app/light/mobile/deleted-item.webp" width="320" alt="App, deleted-item, light"></td><td>16.4%<br>accepted 10%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/DeletedItemDark.png" width="320" alt="Board DeletedItemDark"></td><td><img src="app/dark/mobile/deleted-item.webp" width="320" alt="App, deleted-item, dark"></td><td>17.1%<br>accepted 11%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

## Members

### members

Route `/more/members`

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/Members.png" width="320" alt="Board Members"></td><td><img src="app/light/mobile/members.webp" width="320" alt="App, members, light"></td><td>0.9%</td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/MembersDark.png" width="320" alt="Board MembersDark"></td><td><img src="app/dark/mobile/members.webp" width="320" alt="App, members, dark"></td><td>0.9%</td></tr>
</table>

### members-alone

Route `/more/members` · the only member of the group

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/MembersAlone.png" width="320" alt="Board MembersAlone"></td><td><img src="app/light/mobile/members-alone.webp" width="320" alt="App, members-alone, light"></td><td>2.6%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/MembersAloneDark.png" width="320" alt="Board MembersAloneDark"></td><td><img src="app/dark/mobile/members-alone.webp" width="320" alt="App, members-alone, dark"></td><td>2.6%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

## Presets

### presets

Route `/more/presets`

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/Presets.png" width="320" alt="Board Presets"></td><td><img src="app/light/mobile/presets.webp" width="320" alt="App, presets, light"></td><td>5.5%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/PresetsDark.png" width="320" alt="Board PresetsDark"></td><td><img src="app/dark/mobile/presets.webp" width="320" alt="App, presets, dark"></td><td>5.4%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

## Preset

### preset-editor

Route `/more/presets/:presetId`

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/PresetEditor.png" width="320" alt="Board PresetEditor"></td><td><img src="app/light/mobile/preset-editor.webp" width="320" alt="App, preset-editor, light"></td><td>15.2%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/PresetEditorDark.png" width="320" alt="Board PresetEditorDark"></td><td><img src="app/dark/mobile/preset-editor.webp" width="320" alt="App, preset-editor, dark"></td><td>15.3%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

## Categories

### categories

Route `/more/categories`

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/Categories.png" width="320" alt="Board Categories"></td><td><img src="app/light/mobile/categories.webp" width="320" alt="App, categories, light"></td><td>9.6%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/CategoriesDark.png" width="320" alt="Board CategoriesDark"></td><td><img src="app/dark/mobile/categories.webp" width="320" alt="App, categories, dark"></td><td>10%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### categories-group-budget

Route `/more/categories` · the Group budget sheet

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/CategoriesGroupBudget.png" width="320" alt="Board CategoriesGroupBudget"></td><td><img src="app/light/mobile/categories-group-budget.webp" width="320" alt="App, categories-group-budget, light"></td><td>13.3%</td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/CategoriesGroupBudgetDark.png" width="320" alt="Board CategoriesGroupBudgetDark"></td><td><img src="app/dark/mobile/categories-group-budget.webp" width="320" alt="App, categories-group-budget, dark"></td><td>11.9%</td></tr>
</table>

### categories-deleted

Route `/more/categories` · a deleted category (gap 103)

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/CategoriesDeleted.png" width="320" alt="Board CategoriesDeleted"></td><td><img src="app/light/mobile/categories-deleted.webp" width="320" alt="App, categories-deleted, light"></td><td>11.6%<br>accepted 12%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/CategoriesDeletedDark.png" width="320" alt="Board CategoriesDeletedDark"></td><td><img src="app/dark/mobile/categories-deleted.webp" width="320" alt="App, categories-deleted, dark"></td><td>12.7%<br>accepted 13%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### categories-limit

Route `/more/categories` · at the limit of categories of your own (gap 104)

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/CategoriesLimit.png" width="320" alt="Board CategoriesLimit"></td><td><img src="app/light/mobile/categories-limit.webp" width="320" alt="App, categories-limit, light"></td><td>2.1%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/CategoriesLimitDark.png" width="320" alt="Board CategoriesLimitDark"></td><td><img src="app/dark/mobile/categories-limit.webp" width="320" alt="App, categories-limit, dark"></td><td>2%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

## Category

### category-detail

Route `/more/categories/:categoryId` · a built-in category

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/CategoryDetail.png" width="320" alt="Board CategoryDetail"></td><td><img src="app/light/mobile/category-detail.webp" width="320" alt="App, category-detail, light"></td><td>4.5%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/CategoryDetailDark.png" width="320" alt="Board CategoryDetailDark"></td><td><img src="app/dark/mobile/category-detail.webp" width="320" alt="App, category-detail, dark"></td><td>4.6%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### category-budget

Route `/more/categories/:categoryId` · the Monthly budget sheet

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/CategoryBudget.png" width="320" alt="Board CategoryBudget"></td><td><img src="app/light/mobile/category-budget.webp" width="320" alt="App, category-budget, light"></td><td>6.6%</td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/CategoryBudgetDark.png" width="320" alt="Board CategoryBudgetDark"></td><td><img src="app/dark/mobile/category-budget.webp" width="320" alt="App, category-budget, dark"></td><td>5.3%</td></tr>
</table>

### category-new

Route `/more/categories/:categoryId` · New category (gap 99, card-reuse sheet 17)

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/CategoryNew.png" width="320" alt="Board CategoryNew"></td><td><img src="app/light/mobile/category-new.webp" width="320" alt="App, category-new, light"></td><td>11.3%<br>accepted 4%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/CategoryNewDark.png" width="320" alt="Board CategoryNewDark"></td><td><img src="app/dark/mobile/category-new.webp" width="320" alt="App, category-new, dark"></td><td>11.9%<br>accepted 4%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### category-edit

Route `/more/categories/:categoryId/edit` · one of yours, a sub-category (gaps 100, 101)

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/CategoryEdit.png" width="320" alt="Board CategoryEdit"></td><td><img src="app/light/mobile/category-edit.webp" width="320" alt="App, category-edit, light"></td><td>11.5%</td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/CategoryEditDark.png" width="320" alt="Board CategoryEditDark"></td><td><img src="app/dark/mobile/category-edit.webp" width="320" alt="App, category-edit, dark"></td><td>11.5%</td></tr>
</table>

### category-detail-yours

Route `/more/categories/:categoryId` · one of yours, top level (gap 102)

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/CategoryDetailYours.png" width="320" alt="Board CategoryDetailYours"></td><td><img src="app/light/mobile/category-detail-yours.webp" width="320" alt="App, category-detail-yours, light"></td><td>4.1%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/CategoryDetailYoursDark.png" width="320" alt="Board CategoryDetailYoursDark"></td><td><img src="app/dark/mobile/category-detail-yours.webp" width="320" alt="App, category-detail-yours, dark"></td><td>4.2%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

## Recurring

### recurring

Route `/more/recurring`

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/Recurring.png" width="320" alt="Board Recurring"></td><td><img src="app/light/mobile/recurring.webp" width="320" alt="App, recurring, light"></td><td>4.6%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/RecurringDark.png" width="320" alt="Board RecurringDark"></td><td><img src="app/dark/mobile/recurring.webp" width="320" alt="App, recurring, dark"></td><td>4.6%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### recurring-editor

Route `/more/recurring/:billId`

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/RecurringEditor.png" width="320" alt="Board RecurringEditor"></td><td><img src="app/light/mobile/recurring-editor.webp" width="320" alt="App, recurring-editor, light"></td><td>2.8%<br>accepted 9%:<br><em>Board drawn from the app on 17 Dec and 0.2-0.6% from it locally; CI scores this pair about 8-10% higher and its pictures cannot be fetched from the cloud box to see why. Not reviewed yet.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/RecurringEditorDark.png" width="320" alt="Board RecurringEditorDark"></td><td><img src="app/dark/mobile/recurring-editor.webp" width="320" alt="App, recurring-editor, dark"></td><td>3%<br>accepted 9%:<br><em>Board drawn from the app on 17 Dec and 0.2-0.6% from it locally; CI scores this pair about 8-10% higher and its pictures cannot be fetched from the cloud box to see why. Not reviewed yet.</em></td></tr>
</table>

### recurring-bills

Route `/more/recurring` · bills that ran a few times, one whose amount varies

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/RecurringBills.png" width="320" alt="Board RecurringBills"></td><td><img src="app/light/mobile/recurring-bills.webp" width="320" alt="App, recurring-bills, light"></td><td>1.9%<br>accepted 8%:<br><em>Board drawn from the app on 17 Dec and 0.2-0.6% from it locally; CI scores this pair about 8-10% higher and its pictures cannot be fetched from the cloud box to see why. Not reviewed yet.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/RecurringBillsDark.png" width="320" alt="Board RecurringBillsDark"></td><td><img src="app/dark/mobile/recurring-bills.webp" width="320" alt="App, recurring-bills, dark"></td><td>2.2%<br>accepted 8%:<br><em>Board drawn from the app on 17 Dec and 0.2-0.6% from it locally; CI scores this pair about 8-10% higher and its pictures cannot be fetched from the cloud box to see why. Not reviewed yet.</em></td></tr>
</table>

### recurring-editor-steps

Route `/more/recurring/:billId` · a bill whose amount changes from a date (Steps)

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/RecurringEditorSteps.png" width="320" alt="Board RecurringEditorSteps"></td><td><img src="app/light/mobile/recurring-editor-steps.webp" width="320" alt="App, recurring-editor-steps, light"></td><td>3.5%<br>accepted 9%:<br><em>Board drawn from the app on 17 Dec and 0.2-0.6% from it locally; CI scores this pair about 8-10% higher and its pictures cannot be fetched from the cloud box to see why. Not reviewed yet.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/RecurringEditorStepsDark.png" width="320" alt="Board RecurringEditorStepsDark"></td><td><img src="app/dark/mobile/recurring-editor-steps.webp" width="320" alt="App, recurring-editor-steps, dark"></td><td>3.5%<br>accepted 9%:<br><em>Board drawn from the app on 17 Dec and 0.2-0.6% from it locally; CI scores this pair about 8-10% higher and its pictures cannot be fetched from the cloud box to see why. Not reviewed yet.</em></td></tr>
</table>

### recurring-editor-varies

Route `/more/recurring/:billId` · a bill whose amount varies, estimate from the last bills

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/RecurringEditorVaries.png" width="320" alt="Board RecurringEditorVaries"></td><td><img src="app/light/mobile/recurring-editor-varies.webp" width="320" alt="App, recurring-editor-varies, light"></td><td>2.5%<br>accepted 9%:<br><em>Board drawn from the app on 17 Dec and 0.2-0.6% from it locally; CI scores this pair about 8-10% higher and its pictures cannot be fetched from the cloud box to see why. Not reviewed yet.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/RecurringEditorVariesDark.png" width="320" alt="Board RecurringEditorVariesDark"></td><td><img src="app/dark/mobile/recurring-editor-varies.webp" width="320" alt="App, recurring-editor-varies, dark"></td><td>2.6%<br>accepted 9%:<br><em>Board drawn from the app on 17 Dec and 0.2-0.6% from it locally; CI scores this pair about 8-10% higher and its pictures cannot be fetched from the cloud box to see why. Not reviewed yet.</em></td></tr>
</table>

### recurring-editor-varies-set

Route `/more/recurring/:billId` · a bill whose amount varies, estimate from a set amount (a Direct Debit)

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/RecurringEditorVariesSet.png" width="320" alt="Board RecurringEditorVariesSet"></td><td><img src="app/light/mobile/recurring-editor-varies-set.webp" width="320" alt="App, recurring-editor-varies-set, light"></td><td>2.6%<br>accepted 10%:<br><em>Board drawn from the app on 17 Dec and 0.2-0.6% from it locally; CI scores this pair about 8-10% higher and its pictures cannot be fetched from the cloud box to see why. Not reviewed yet.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/RecurringEditorVariesSetDark.png" width="320" alt="Board RecurringEditorVariesSetDark"></td><td><img src="app/dark/mobile/recurring-editor-varies-set.webp" width="320" alt="App, recurring-editor-varies-set, dark"></td><td>2.6%<br>accepted 10%:<br><em>Board drawn from the app on 17 Dec and 0.2-0.6% from it locally; CI scores this pair about 8-10% higher and its pictures cannot be fetched from the cloud box to see why. Not reviewed yet.</em></td></tr>
</table>

## Settings

### settings-pin

Route `/more` · the Group PIN row on More: the PIN sheet, no PIN yet

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/SettingsPin.png" width="320" alt="Board SettingsPin"></td><td><img src="app/light/mobile/settings-pin.webp" width="320" alt="App, settings-pin, light"></td><td>22.8%</td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/SettingsPinDark.png" width="320" alt="Board SettingsPinDark"></td><td><img src="app/dark/mobile/settings-pin.webp" width="320" alt="App, settings-pin, dark"></td><td>19%</td></tr>
</table>

### settings-link

Route `/more` · the Group link row on More: the new link sheet

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/SettingsLink.png" width="320" alt="Board SettingsLink"></td><td><img src="app/light/mobile/settings-link.webp" width="320" alt="App, settings-link, light"></td><td>1.8%<br>accepted 4%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/SettingsLinkDark.png" width="320" alt="Board SettingsLinkDark"></td><td><img src="app/dark/mobile/settings-link.webp" width="320" alt="App, settings-link, dark"></td><td>2.4%<br>accepted 4%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### settings-leave

Route `/more` · the Leave row on More: the leave confirm sheet

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/SettingsLeave.png" width="320" alt="Board SettingsLeave"></td><td><img src="app/light/mobile/settings-leave.webp" width="320" alt="App, settings-leave, light"></td><td>26.3%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/SettingsLeaveDark.png" width="320" alt="Board SettingsLeaveDark"></td><td><img src="app/dark/mobile/settings-leave.webp" width="320" alt="App, settings-leave, dark"></td><td>1.9%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### settings-delete

Route `/more` · the Delete row on More: the delete confirm sheet

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/SettingsDelete.png" width="320" alt="Board SettingsDelete"></td><td><img src="app/light/mobile/settings-delete.webp" width="320" alt="App, settings-delete, light"></td><td>29.1%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/SettingsDeleteDark.png" width="320" alt="Board SettingsDeleteDark"></td><td><img src="app/dark/mobile/settings-delete.webp" width="320" alt="App, settings-delete, dark"></td><td>2.3%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### settings-pin-set

Route `/more` · the Group PIN row on More with a PIN: change it

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/SettingsPinSet.png" width="320" alt="Board SettingsPinSet"></td><td><img src="app/light/mobile/settings-pin-set.webp" width="320" alt="App, settings-pin-set, light"></td><td>21%</td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/SettingsPinSetDark.png" width="320" alt="Board SettingsPinSetDark"></td><td><img src="app/dark/mobile/settings-pin-set.webp" width="320" alt="App, settings-pin-set, dark"></td><td>17.5%</td></tr>
</table>

### settings-pin-remove

Route `/more` · the Group PIN row on More with a PIN: remove it

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/SettingsPinRemove.png" width="320" alt="Board SettingsPinRemove"></td><td><img src="app/light/mobile/settings-pin-remove.webp" width="320" alt="App, settings-pin-remove, light"></td><td>1.6%</td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/SettingsPinRemoveDark.png" width="320" alt="Board SettingsPinRemoveDark"></td><td><img src="app/dark/mobile/settings-pin-remove.webp" width="320" alt="App, settings-pin-remove, dark"></td><td>1.9%</td></tr>
</table>

## Export

### export

Route `/more/export`

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/Export.png" width="320" alt="Board Export"></td><td><img src="app/light/mobile/export.webp" width="320" alt="App, export, light"></td><td>3.8%<br>accepted 13%:<br><em>Board redrawn from the app on the fixture (PR 181) and scores 0.4% locally with the board fonts. CI draws the app with the runner's own fonts, which moves the text.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ExportDark.png" width="320" alt="Board ExportDark"></td><td><img src="app/dark/mobile/export.webp" width="320" alt="App, export, dark"></td><td>3.6%<br>accepted 13%:<br><em>Board redrawn from the app on the fixture (PR 181) and scores 0.4% locally with the board fonts. CI draws the app with the runner's own fonts, which moves the text.</em></td></tr>
</table>

## Print

### print-summary

Route `/more/export/print`

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/PrintSummary.png" width="320" alt="Board PrintSummary"></td><td><img src="app/light/mobile/print-summary.webp" width="320" alt="App, print-summary, light"></td><td>5.2%<br>accepted 14%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/PrintSummaryDark.png" width="320" alt="Board PrintSummaryDark"></td><td><img src="app/dark/mobile/print-summary.webp" width="320" alt="App, print-summary, dark"></td><td>6%<br>accepted 14%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

## Import

### import-other

Route `/more/import`

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ImportOther.png" width="320" alt="Board ImportOther"></td><td><img src="app/light/mobile/import-other.webp" width="320" alt="App, import-other, light"></td><td>3.1%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ImportOtherDark.png" width="320" alt="Board ImportOtherDark"></td><td><img src="app/dark/mobile/import-other.webp" width="320" alt="App, import-other, dark"></td><td>3.1%<br>accepted 9%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### import-members

Route `/more/import` · step 2: match the members

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ImportMembers.png" width="320" alt="Board ImportMembers"></td><td><img src="app/light/mobile/import-members.webp" width="320" alt="App, import-members, light"></td><td>1.6%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ImportMembersDark.png" width="320" alt="Board ImportMembersDark"></td><td><img src="app/dark/mobile/import-members.webp" width="320" alt="App, import-members, dark"></td><td>1.8%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### import-rates

Route `/more/import` · step 3: rates for the other currencies

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ImportRates.png" width="320" alt="Board ImportRates"></td><td><img src="app/light/mobile/import-rates.webp" width="320" alt="App, import-rates, light"></td><td>14%<br>accepted 16%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ImportRatesDark.png" width="320" alt="Board ImportRatesDark"></td><td><img src="app/dark/mobile/import-rates.webp" width="320" alt="App, import-rates, dark"></td><td>13.8%<br>accepted 16%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### import-repeats

Route `/more/import` · repeat bills: rows that come back each month become recurring bills

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ImportRepeats.png" width="320" alt="Board ImportRepeats"></td><td><img src="app/light/mobile/import-repeats.webp" width="320" alt="App, import-repeats, light"></td><td>3.7%<br>accepted 13%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ImportRepeatsDark.png" width="320" alt="Board ImportRepeatsDark"></td><td><img src="app/dark/mobile/import-repeats.webp" width="320" alt="App, import-repeats, dark"></td><td>3.8%<br>accepted 13%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### import-check

Route `/more/import` · step 5: the check before the import

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ImportCheck.png" width="320" alt="Board ImportCheck"></td><td><img src="app/light/mobile/import-check.webp" width="320" alt="App, import-check, light"></td><td>3.2%<br>accepted 11%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ImportCheckDark.png" width="320" alt="Board ImportCheckDark"></td><td><img src="app/dark/mobile/import-check.webp" width="320" alt="App, import-check, dark"></td><td>3.2%<br>accepted 11%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### import-check-repeats

Route `/more/import` · the check with recurring bills and their runs counted

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/ImportCheckRepeats.png" width="320" alt="Board ImportCheckRepeats"></td><td><img src="app/light/mobile/import-check-repeats.webp" width="320" alt="App, import-check-repeats, light"></td><td>6.3%<br>accepted 14%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/ImportCheckRepeatsDark.png" width="320" alt="Board ImportCheckRepeatsDark"></td><td><img src="app/dark/mobile/import-check-repeats.webp" width="320" alt="App, import-check-repeats, dark"></td><td>6.5%<br>accepted 14%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

## Not

### not-found

Route `*`

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/NotFound.png" width="320" alt="Board NotFound"></td><td><img src="app/light/mobile/not-found.webp" width="320" alt="App, not-found, light"></td><td>1.5%<br>accepted 4%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/NotFoundDark.png" width="320" alt="Board NotFoundDark"></td><td><img src="app/dark/mobile/not-found.webp" width="320" alt="App, not-found, dark"></td><td>1.5%<br>accepted 4%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

## Account

### account-signed-out

Route `/account` · signed out

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AccountSignedOut.png" width="320" alt="Board AccountSignedOut"></td><td><img src="app/light/mobile/account-signed-out.webp" width="320" alt="App, account-signed-out, light"></td><td>2.8%<br>accepted 12%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AccountSignedOutDark.png" width="320" alt="Board AccountSignedOutDark"></td><td><img src="app/dark/mobile/account-signed-out.webp" width="320" alt="App, account-signed-out, dark"></td><td>2.4%<br>accepted 13%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### account-show-code

Route `/account` · signed out, Show a code: a device code waits for approval

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AccountShowCode.png" width="320" alt="Board AccountShowCode"></td><td><img src="app/light/mobile/account-show-code.webp" width="320" alt="App, account-show-code, light"></td><td>16%<br>accepted 19%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AccountShowCodeDark.png" width="320" alt="Board AccountShowCodeDark"></td><td><img src="app/dark/mobile/account-show-code.webp" width="320" alt="App, account-show-code, dark"></td><td>16.1%<br>accepted 19%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### account-recovery-code

Route `/account` · signed in with the recovery code: the new code, shown once

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AccountRecoveryCode.png" width="320" alt="Board AccountRecoveryCode"></td><td><img src="app/light/mobile/account-recovery-code.webp" width="320" alt="App, account-recovery-code, light"></td><td>2.6%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AccountRecoveryCodeDark.png" width="320" alt="Board AccountRecoveryCodeDark"></td><td><img src="app/dark/mobile/account-recovery-code.webp" width="320" alt="App, account-recovery-code, dark"></td><td>2.7%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### account-signed-in

Route `/account` · signed in, two passkeys

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AccountSignedIn.png" width="320" alt="Board AccountSignedIn"></td><td><img src="app/light/mobile/account-signed-in.webp" width="320" alt="App, account-signed-in, light"></td><td>2.4%<br>accepted 10%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AccountSignedInDark.png" width="320" alt="Board AccountSignedInDark"></td><td><img src="app/dark/mobile/account-signed-in.webp" width="320" alt="App, account-signed-in, dark"></td><td>2.3%<br>accepted 10%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### account-device-code

Route `/account` · signed in, Show a code: a pairing code

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AccountDeviceCode.png" width="320" alt="Board AccountDeviceCode"></td><td><img src="app/light/mobile/account-device-code.webp" width="320" alt="App, account-device-code, light"></td><td>16.4%<br>accepted 20%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AccountDeviceCodeDark.png" width="320" alt="Board AccountDeviceCodeDark"></td><td><img src="app/dark/mobile/account-device-code.webp" width="320" alt="App, account-device-code, dark"></td><td>16.5%<br>accepted 20%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### account-scan

Route `/account` · signed in, Scan a code

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AccountScan.png" width="320" alt="Board AccountScan"></td><td><img src="app/light/mobile/account-scan.webp" width="320" alt="App, account-scan, light"></td><td>32.9%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AccountScanDark.png" width="320" alt="Board AccountScanDark"></td><td><img src="app/dark/mobile/account-scan.webp" width="320" alt="App, account-scan, dark"></td><td>6%<br>accepted 6%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### account-approve

Route `/account` · signed in, a typed device code

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AccountApprove.png" width="320" alt="Board AccountApprove"></td><td><img src="app/light/mobile/account-approve.webp" width="320" alt="App, account-approve, light"></td><td>10.4%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AccountApproveDark.png" width="320" alt="Board AccountApproveDark"></td><td><img src="app/dark/mobile/account-approve.webp" width="320" alt="App, account-approve, dark"></td><td>2%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
</table>

### account-sso-signed-out

Route `/account` · signed out, Kanidm SSO and app passkeys (D57)

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AccountSsoSignedOut.png" width="320" alt="Board AccountSsoSignedOut"></td><td><img src="app/light/mobile/account-sso-signed-out.webp" width="320" alt="App, account-sso-signed-out, light"></td><td>0.2%<br>accepted 15%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AccountSsoSignedOutDark.png" width="320" alt="Board AccountSsoSignedOutDark"></td><td><img src="app/dark/mobile/account-sso-signed-out.webp" width="320" alt="App, account-sso-signed-out, dark"></td><td>0.1%<br>accepted 17%:<br><em>Dark scored on main runs only: set from the light score (+2) until a main run gives its own.</em></td></tr>
</table>

### account-sso-refused

Route `/account` · back from Kanidm, not allowed (D57)

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AccountSsoRefused.png" width="320" alt="Board AccountSsoRefused"></td><td><img src="app/light/mobile/account-sso-refused.webp" width="320" alt="App, account-sso-refused, light"></td><td>0.2%<br>accepted 16%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AccountSsoRefusedDark.png" width="320" alt="Board AccountSsoRefusedDark"></td><td><img src="app/dark/mobile/account-sso-refused.webp" width="320" alt="App, account-sso-refused, dark"></td><td>0.1%<br>accepted 18%:<br><em>Dark scored on main runs only: set from the light score (+2) until a main run gives its own.</em></td></tr>
</table>

### account-sso-signed-in

Route `/account` · signed in, two passkeys, Kanidm linked (D57)

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AccountSsoSignedIn.png" width="320" alt="Board AccountSsoSignedIn"></td><td><img src="app/light/mobile/account-sso-signed-in.webp" width="320" alt="App, account-sso-signed-in, light"></td><td>0.1%<br>accepted 11%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AccountSsoSignedInDark.png" width="320" alt="Board AccountSsoSignedInDark"></td><td><img src="app/dark/mobile/account-sso-signed-in.webp" width="320" alt="App, account-sso-signed-in, dark"></td><td>0.1%<br>accepted 13%:<br><em>Dark scored on main runs only: set from the light score (+2) until a main run gives its own.</em></td></tr>
</table>

### account-sso-move

Route `/account` · move to Kanidm only, confirm (D57)

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AccountSsoMove.png" width="320" alt="Board AccountSsoMove"></td><td><img src="app/light/mobile/account-sso-move.webp" width="320" alt="App, account-sso-move, light"></td><td>0.1%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AccountSsoMoveDark.png" width="320" alt="Board AccountSsoMoveDark"></td><td><img src="app/dark/mobile/account-sso-move.webp" width="320" alt="App, account-sso-move, dark"></td><td>0.1%<br>accepted 10%:<br><em>Dark scored on main runs only: set from the light score (+2) until a main run gives its own.</em></td></tr>
</table>

### account-sso-unlinked

Route `/account` · signed in, Kanidm not linked (D57)

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AccountSsoUnlinked.png" width="320" alt="Board AccountSsoUnlinked"></td><td><img src="app/light/mobile/account-sso-unlinked.webp" width="320" alt="App, account-sso-unlinked, light"></td><td>0%<br>accepted 11%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AccountSsoUnlinkedDark.png" width="320" alt="Board AccountSsoUnlinkedDark"></td><td><img src="app/dark/mobile/account-sso-unlinked.webp" width="320" alt="App, account-sso-unlinked, dark"></td><td>0%<br>accepted 13%:<br><em>Dark scored on main runs only: set from the light score (+2) until a main run gives its own.</em></td></tr>
</table>

### account-sso-only-signed-out

Route `/account` · signed out, SSO_ONLY (D57)

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AccountSsoOnlySignedOut.png" width="320" alt="Board AccountSsoOnlySignedOut"></td><td><img src="app/light/mobile/account-sso-only-signed-out.webp" width="320" alt="App, account-sso-only-signed-out, light"></td><td>0.1%<br>accepted 8%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AccountSsoOnlySignedOutDark.png" width="320" alt="Board AccountSsoOnlySignedOutDark"></td><td><img src="app/dark/mobile/account-sso-only-signed-out.webp" width="320" alt="App, account-sso-only-signed-out, dark"></td><td>0.1%<br>accepted 10%:<br><em>Dark scored on main runs only: set from the light score (+2) until a main run gives its own.</em></td></tr>
</table>

### account-sso-only-signed-in

Route `/account` · signed in, SSO_ONLY, Kanidm only (D57)

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AccountSsoOnlySignedIn.png" width="320" alt="Board AccountSsoOnlySignedIn"></td><td><img src="app/light/mobile/account-sso-only-signed-in.webp" width="320" alt="App, account-sso-only-signed-in, light"></td><td>0%<br>accepted 5%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AccountSsoOnlySignedInDark.png" width="320" alt="Board AccountSsoOnlySignedInDark"></td><td><img src="app/dark/mobile/account-sso-only-signed-in.webp" width="320" alt="App, account-sso-only-signed-in, dark"></td><td>0%<br>accepted 7%:<br><em>Dark scored on main runs only: set from the light score (+2) until a main run gives its own.</em></td></tr>
</table>

### account-sso-link-only

Route `/account` · SSO_ONLY, account made before SSO (D57)

<table>
<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>
<tr><th>Light</th><td><img src="boards/light/mobile/AccountSsoLinkOnly.png" width="320" alt="Board AccountSsoLinkOnly"></td><td><img src="app/light/mobile/account-sso-link-only.webp" width="320" alt="App, account-sso-link-only, light"></td><td>0%<br>accepted 7%:<br><em>Not reviewed yet: compare the pair on docs/design/README.md and say what differs.</em></td></tr>
<tr><th>Dark</th><td><img src="boards/dark/mobile/AccountSsoLinkOnlyDark.png" width="320" alt="Board AccountSsoLinkOnlyDark"></td><td><img src="app/dark/mobile/account-sso-link-only.webp" width="320" alt="App, account-sso-link-only, dark"></td><td>0%<br>accepted 9%:<br><em>Dark scored on main runs only: set from the light score (+2) until a main run gives its own.</em></td></tr>
</table>
