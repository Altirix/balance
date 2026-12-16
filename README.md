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

Balance is a web app for sharing costs with friends, family, and flatmates. You make a group, share one link, and everyone adds what they paid. Balance shows who owes whom, with the fewest payments. It installs on a phone like an app and keeps working with no signal.

Balance is free software. You run it on your own server, or use a server that someone you trust runs.

## Use it

Someone sent you a group link? Open it on your phone. Then:

1. Tap your name on "Who are you?".
2. Tap "Add expense", enter the amount and a description, and tap "Save expense".
3. Open the Balances tab to see where you stand and who you pay.
4. Tap "Settle up" when someone pays, then "Mark as paid".

The [user guide](docs/guide/README.md) covers the rest: splits, receipt scans, recurring bills, currencies, offline use, and moving your data.

## Run it

You can host Balance for your own groups. With Docker Compose, copy each `config/*.env.example` file to `config/*.env` and set real passwords. Then build and start the stack:

```bash
docker compose -f deploy/compose.yaml build
docker compose -f deploy/compose.yaml up -d
```

Create the first group. The tool prints the join link once:

```bash
docker compose -f deploy/compose.yaml exec api node --import tsx src/admin/cli.ts groups create --name "Flat 3" --currency GBP --member Ana --member Ben --base-url https://balance.example.org
```

On NixOS, use the module in [Altirix/nix-packages](https://github.com/Altirix/nix-packages). There the same command is `sudo balance-admin groups create ...`.

The [operator guide](deploy/README.md) has the full quick start, the group commands, and the reference.

## Build on it

The [developer guide](docs/guide/developer-guide.md) explains how Balance is built. It shows the repository layout, how to run it locally, and how to run the tests. Then it points to the reference documents. Read [Contributing](CONTRIBUTING.md) before you send a change.

### Checks on every change

Each pull request must pass these checks before it merges. The badges at the top show the latest results on `main`.

| Check | What it guards |
|---|---|
| Unit tests with coverage | At least 92% of lines must run, and 80% of the lines a change touches. |
| Mutation testing | Changed money code is altered on purpose, and the tests must catch it. |
| End-to-end tests | The main screens run in a real browser, with an accessibility check in light and dark. |
| Lint and types | Strict TypeScript, a complexity limit, and rules for hooks and promises. |
| Dead code and copies | No unused files or packages, and under 1% copied lines. |
| Module graph | No import cycles, and each package uses only the layers it may. |
| Database | Migrations run on Postgres 17 and 19, and a 17 to 19 upgrade works. |
| Privacy and size | The built app contacts no third party, and stays inside its size budget. |
| Security scan | CodeQL looks for security problems on each change and every week. |

A release also runs mutation testing on all the money code, and Lighthouse on the main pages. [Code quality checks](docs/guide/developer-guide.md#10-code-quality-checks) has the commands and the limits.

The [documentation index](docs/README.md) lists every document in these three parts.

## Why Balance

| | |
|---|---|
| **No sign up** | The group link is the key. Open it, pick your name, and you are in. No email, no password, no sign up. An optional passkey account locks your payment details. |
| **Works offline** | Add expenses on a train or on a plane. They sit safely on your phone and sync when the signal returns. |
| **No ads, no trackers** | The app loads no third-party script and sends no analytics. A build check fails if one slips in. |
| **Exact money maths** | Every amount is a whole number of cents. Shares always add up to the total, down to the last cent. |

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

### Good to know

| Topic | What to expect |
|---|---|
| Receipt reading | The default reader, "On-device OCR", runs on your phone, so the photos are processed on the device. It reads English only. The first scan downloads the reader once, about 21 MB. A weak phone uses a smaller, less exact reader of about 7 MB. A long receipt can take tens of seconds a photo. |
| Server reading | The person who runs your server can turn on an optional server reader, "External LLM": the hosted Claude API of Anthropic. Then the photos are uploaded to the server and sent on to Anthropic. You choose it for each scan. |
| Keeping photos | Optional. "Keep the photos with the expense" uploads them and stores them on the server with the expense, where the group can view them later. |
| Docker deploy | The Docker files have not yet been built or run by the project. Expect to fix small things on the first build. See the [operator guide](deploy/README.md). |
| Encryption | Group data is not end-to-end encrypted. The server holds it so that phones can sync. Members and the person who runs the server can read it. |

## How it works

Every change is an event, and events are never edited or deleted. Balances come from replaying the log, on the phone and on the server. The same log gives the activity log with undo, offline sync, and correct history when people move in or out. The [developer guide](docs/guide/developer-guide.md) explains it with a diagram, and lists the tech stack.

## Security and contributing

Report a security problem privately, as [SECURITY.md](SECURITY.md) says. For changes, read [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Balance is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE). You may use, change and share it for any noncommercial purpose; commercial use needs separate permission from the author.
