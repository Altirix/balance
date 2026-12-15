# Balance

[![CI](https://github.com/Altirix/balance/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Altirix/balance/actions/workflows/ci.yml?query=branch%3Amain)
[![CodeQL](https://github.com/Altirix/balance/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/Altirix/balance/actions/workflows/codeql.yml?query=branch%3Amain)
[![Coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/Altirix/balance/badges/coverage.json)](docs/guide/developer-guide.md#101-coverage)
[![Mutation score](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/Altirix/balance/badges/mutation.json)](docs/guide/developer-guide.md#104-mutation-testing)
[![Lighthouse performance](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/Altirix/balance/badges/lighthouse-performance.json)](docs/guide/developer-guide.md#11-making-a-release)
[![Lighthouse accessibility](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/Altirix/balance/badges/lighthouse-accessibility.json)](docs/guide/developer-guide.md#11-making-a-release)
[![License: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-blue)](LICENSE)

A web app for splitting shared costs in a group. Source-available under PolyForm Noncommercial 1.0.0, self-hosted.

<p align="center">
  <img src="docs/img/screens/01-group-home.png" width="190" alt="Your balance, your transfers, and the balance of each member">
  <img src="docs/img/screens/02-add-expense.png" width="190" alt="Add an expense with the Details and Paid by cards">
  <img src="docs/img/screens/03-split-editor.png" width="190" alt="The split card on Shares, with percents">
  <img src="docs/img/screens/04-settle-up.png" width="190" alt="Settle up with the balances after this payment">
</p>

Make a group, share its link, and add what each person paid. Balance works out who owes whom with the fewest payments. It installs as a phone app and works offline.

## Features

### Receipt scan

- Scan a photo, PDF or screenshot of a receipt. It is read on the phone; a server reader is optional.
- Fix lines, quantities and discounts, then assign items to people. Everyone can pick their own items on their own phone.
- Tax, tip and named fees are split by item value, equally, or to one person.

<p align="center">
  <img src="docs/design/app/light/mobile/scan-scanned.webp" width="190" alt="The scanned receipt with items and charges">
  <img src="docs/design/app/light/mobile/scan-form.webp" width="190" alt="The expense filled in from the scan">
  <img src="docs/design/app/light/mobile/scan-assign.webp" width="190" alt="Choosing items for each person">
  <img src="docs/design/app/light/mobile/scan-who.webp" width="190" alt="Who had an item, with shares">
</p>

<p align="center">
  <img src="docs/design/app/light/desktop/scan-desk-assign.webp" width="760" alt="Assigning items on a wide screen">
</p>

### Splitting and settling

- Split equally, by shares, by exact amounts or by item, with several payers and saved presets.
- Settle up with the fewest transfers, part payments, and pay links for PayPal, Monzo, Revolut and Venmo.
- Expenses in any currency, at the day's rate or a rate you set.
- Recurring bills: weekly, monthly or yearly.

<p align="center">
  <img src="docs/design/app/light/mobile/add-expense-shares.webp" width="190" alt="Split by shares">
  <img src="docs/design/app/light/mobile/add-expense-payers.webp" width="190" alt="Several payers">
  <img src="docs/design/app/light/mobile/settle-up-partial.webp" width="190" alt="A part payment">
  <img src="docs/design/app/light/mobile/pay.webp" width="190" alt="Pay with Revolut, PayPal or IBAN">
</p>

### Expenses, summary and activity

- Search with plain words or filters such as `paid:ben` and `>30`, and pick dates on a calendar.
- Summary by day, category and member, with categories, sub-categories and monthly budgets.
- Activity log with undo. Conflicting offline edits are kept side by side.

<p align="center">
  <img src="docs/design/app/light/mobile/expenses-search-suggest.webp" width="190" alt="Search with a suggested filter">
  <img src="docs/design/app/light/mobile/summary-month-opened.webp" width="190" alt="A month of spending">
  <img src="docs/design/app/light/mobile/category-detail.webp" width="190" alt="A category with its budget and sub-categories">
  <img src="docs/design/app/light/mobile/activity-undo.webp" width="190" alt="The activity log with undo">
</p>

### Also

- Works offline; changes sync when the connection returns.
- No account, email, ads or trackers. An optional passkey locks your payment details.
- Export to CSV, PDF or JSON. Import from Splitwise or Settle Up.
- Phone and desktop layouts, light and dark.

<p align="center">
  <img src="docs/design/app/light/mobile/expenses-waiting.webp" width="190" alt="An expense saved offline, waiting to sync">
  <img src="docs/design/app/light/mobile/recurring.webp" width="190" alt="Recurring bills">
  <img src="docs/design/app/light/mobile/export.webp" width="190" alt="Export and import">
</p>

<p align="center">
  <img src="docs/design/app/light/desktop/balances-desktop.webp" width="760" alt="Balances on a wide screen">
</p>

## Docs

- [User guide](docs/guide/README.md): join a group, add expenses, scan receipts, settle up.
- [Operator guide](deploy/README.md): host Balance with Docker Compose or NixOS.
- [Developer guide](docs/guide/developer-guide.md): layout, local setup, tests and releases. Read [Contributing](CONTRIBUTING.md) before you send a change.
- [Security](SECURITY.md): report a problem privately.

## License

Balance is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE). You may use, change and share it for any noncommercial purpose; commercial use needs separate permission from the author.
