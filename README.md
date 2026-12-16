# Balance

[![CI](https://github.com/Altirix/balance/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Altirix/balance/actions/workflows/ci.yml?query=branch%3Amain)
[![CodeQL](https://github.com/Altirix/balance/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/Altirix/balance/actions/workflows/codeql.yml?query=branch%3Amain)
[![Coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/Altirix/balance/badges/coverage.json)](docs/guide/developer-guide.md#101-coverage)
[![Mutation score](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/Altirix/balance/badges/mutation.json)](docs/guide/developer-guide.md#104-mutation-testing)
[![Lighthouse performance](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/Altirix/balance/badges/lighthouse-performance.json)](docs/guide/developer-guide.md#11-making-a-release)
[![Lighthouse accessibility](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/Altirix/balance/badges/lighthouse-accessibility.json)](docs/guide/developer-guide.md#11-making-a-release)
[![License: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-blue)](LICENSE)

Split bills with a link. No sign up, no ads, works offline.

<p align="center">
  <img src="docs/design/app/light/mobile/balances.webp" width="190" alt="Balances: what you owe and who you pay">
  <img src="docs/design/app/light/mobile/add-expense.webp" width="190" alt="Add an expense">
  <img src="docs/design/app/light/mobile/scan-assign.webp" width="190" alt="Say who had which receipt items">
  <img src="docs/design/app/light/mobile/settle-up.webp" width="190" alt="Settle up with the balances after the payment">
</p>

Balance is a web app for sharing costs with friends, family and flatmates. Make a group, share the link, and everyone adds what they paid. Balance shows who owes whom with the fewest payments. It installs on a phone like an app and keeps working with no signal. It is free software: run it on your own server, or use one run by someone you trust.

## Features

- **Splits your way.** Equal, shares, exact amounts or by item, with several payers and saved presets.
- **Receipt scan.** Photo, PDF or screenshot of a receipt, read on your phone. Tap who had what; tax, tip and fees are shared by item value.
- **Fewest transfers.** Settle up opens on your next payment. Part payments, any member to any member, and pay links for PayPal, Monzo, Revolut and Venmo.
- **Many currencies.** Enter costs in any currency at the day's rate or your own.
- **Recurring bills.** Rent and subscriptions post themselves every week, month or year.
- **Summary, categories and budgets.** Where the money goes by day, category and member, with monthly budgets.
- **Activity and undo.** See every change and undo any of them. Offline edits that clash are kept side by side.
- **Offline first.** Add expenses with no signal; they sync when it returns.
- **Private.** No account, email, ads or trackers. An optional passkey locks your payment details.
- **Your data.** Export CSV, PDF or JSON, and import from Splitwise or Settle Up.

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
