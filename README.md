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
  <img src="docs/design/app/light/mobile/balances.webp" width="190" alt="Balances: what you owe and who you pay">
  <img src="docs/design/app/light/mobile/add-expense.webp" width="190" alt="Add an expense">
  <img src="docs/design/app/light/mobile/scan-assign.webp" width="190" alt="Say who had which receipt items">
  <img src="docs/design/app/light/mobile/settle-up.webp" width="190" alt="Settle up with the balances after the payment">
</p>

Make a group, share its link, and add what each person paid. Balance works out who owes whom with the fewest payments. It installs as a phone app and works offline.

## Features

- Split equally, by shares, by exact amounts or by item, with several payers and saved presets.
- Scan a receipt (photo, PDF or screenshot) on the phone and assign items to people. Tax, tip and fees are split by item value.
- Settle up with the fewest transfers, part payments, and pay links for PayPal, Monzo, Revolut and Venmo.
- Expenses in any currency, at the day's rate or a rate you set.
- Recurring bills: weekly, monthly or yearly.
- Summary by day, category and member, with monthly budgets.
- Activity log with undo. Conflicting offline edits are kept side by side.
- Offline: changes sync when the connection returns.
- No account, email, ads or trackers. An optional passkey locks your payment details.
- Export to CSV, PDF or JSON. Import from Splitwise or Settle Up.

<p align="center">
  <img src="docs/design/app/light/mobile/expenses.webp" width="190" alt="The expense list with search">
  <img src="docs/design/app/light/mobile/summaries.webp" width="190" alt="Spending by day and category">
  <img src="docs/design/app/light/mobile/activity-undo.webp" width="190" alt="The activity log with undo">
  <img src="docs/design/app/light/mobile/categories.webp" width="190" alt="Categories">
</p>

## Docs

- [User guide](docs/guide/README.md): join a group, add expenses, scan receipts, settle up.
- [Operator guide](deploy/README.md): host Balance with Docker Compose or NixOS.
- [Developer guide](docs/guide/developer-guide.md): layout, local setup, tests and releases. Read [Contributing](CONTRIBUTING.md) before you send a change.
- [Security](SECURITY.md): report a problem privately.

## License

Balance is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE). You may use, change and share it for any noncommercial purpose; commercial use needs separate permission from the author.
