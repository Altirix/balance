# Balance

[![CI](https://github.com/Altirix/balance/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Altirix/balance/actions/workflows/ci.yml?query=branch%3Amain)
[![CodeQL](https://github.com/Altirix/balance/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/Altirix/balance/actions/workflows/codeql.yml?query=branch%3Amain)
[![Coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/Altirix/balance/badges/coverage.json)](docs/developer-guide.md#101-coverage)
[![Mutation score](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/Altirix/balance/badges/mutation.json)](docs/developer-guide.md#104-mutation-testing)
[![Lighthouse performance](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/Altirix/balance/badges/lighthouse-performance.json)](docs/developer-guide.md#11-making-a-release)
[![Lighthouse accessibility](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/Altirix/balance/badges/lighthouse-accessibility.json)](docs/developer-guide.md#11-making-a-release)
[![License: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-blue)](LICENSE)

Split bills with a link. No sign up. No ads. Works offline.

<p align="center">
  <img src="docs/img/screens/01-group-home.png" width="190" alt="Your balance, your transfers, and the balance of each member">
  <img src="docs/img/screens/02-add-expense.png" width="190" alt="Add an expense with the Paid by card and category chips">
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

The [user guide](docs/guide/README.md) covers the rest: splits, receipt scans, recurring bills, currencies, offline use, and moving your data. [Privacy](docs/06-privacy.md) lists what is stored and who can read it.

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

The [developer guide](docs/developer-guide.md) explains how Balance is built. It shows the repository layout, how to run it locally, and how to run the tests. Then it points to the reference documents. Read [Contributing](CONTRIBUTING.md) before you send a change.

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

A release also runs mutation testing on all the money code, and Lighthouse on the main pages. [Code quality checks](docs/developer-guide.md#10-code-quality-checks) has the commands and the limits.

The [documentation index](docs/README.md) lists every document in these three parts.

## Why Balance

| | |
|---|---|
| **No sign up** | The group link is the key. Open it, pick your name, and you are in. No email, no password, no sign up. An optional passkey account locks your payment details. |
| **Works offline** | Add expenses on a train or on a plane. They sit safely on your phone and sync when the signal returns. |
| **No ads, no trackers** | The app loads no third-party script and sends no analytics. A build check fails if one slips in. |
| **Exact money maths** | Every amount is a whole number of cents. Shares always add up to the total, down to the last cent. |

## Features

### Splitting

- **Flexible splits.** The split card on the expense form has four tabs: Equal, Shares, Exact, and Items. Shares show each person's percent, so 60/40 is one tap away. Shares always add up to the total.
- **Several payers.** Add a second payer with one tap. The total is shared between the payers, or type what each one paid.
- **Presets.** Save a split such as 40/60 and pick it from "Preset ▾" on the split card.
- **Receipt scan.** Take a photo of a receipt and check the items. Then tap names and items to say who had what. Everyone can pick their own lines on their own phone at the same time. Tax and tip are shared in proportion.
- **Receipt PDFs and screenshots.** Got the receipt as a PDF from the shop's app? Pick the file. The app reads the PDF's own text on your phone, so the lines are exact. A long screenshot of a receipt works too.
- **Guided receipt camera.** Scan a long receipt with the camera in the app. It outlines the paper and says when to hold still or move closer. It takes overlapping photos as you move down.
- **Compare two readings.** Read a receipt on your phone and on the server, then see both side by side. Lines where the readers disagree are marked, and one tap takes either reading.
- **See where each line came from.** Hold the magnifier next to a scanned line to see that spot. The expense keeps a cleaned-up picture of the receipt. It is cut at the totals, so the card slip is left out.

<p align="center">
  <img src="docs/img/screens/07-receipt-assign.png" width="200" alt="Assigning receipt items to members">
  <img src="docs/img/screens/09-expenses.png" width="200" alt="The expense list with currencies and your share">
</p>

- **Find any expense.** Search by words, amounts, and dates, or type filters such as `paid:ana`, `in:food`, or `>50`. A calendar picks a day, a range, or everything before or after a day.

### Settling

- **Fewest transfers.** Balance works out the smallest number of payments that clears every debt. The count is exact for groups of up to 20 members.
- **Settle up in a few taps.** Settle up opens on your next suggested transfer. Change the amount for a part payment and see the balances after it before you save. Or let any member pay any member, add a photo of the bank screenshot, or record it in another currency.
- **Pay links.** Tap Pay and your payment app opens with the amount filled in. PayPal, Monzo, Revolut, and Venmo are supported. IBAN and bank details have copy buttons. Balance never touches the money.

<p align="center">
  <img src="docs/img/screens/08-pay.png" width="200" alt="Pay screen with PayPal link and IBAN">
</p>

### Household

- **Recurring bills.** Set rent or the internet once. It posts every week, month, or year. If the server was down, the missed runs post when it is back.
- **Members come and go.** Give a member a last day, archive them, or let them move back in. Old bills and old balances stay as they were.
- **Summary.** See where the money goes by category, by day, and by member, for this month, this year, all time, or your own dates. Tap a month to see its days, a week to see each day, and a day to see its expenses.
- **Categories and budgets.** Each category has its own page with its spending and its sub-categories. Add your own categories with a line-art icon, and restore one you deleted. Set a monthly budget for the whole group or for one category, and Summary shows how much is left.

<p align="center">
  <img src="docs/img/screens/12-recurring.png" width="200" alt="Recurring bills for a flat">
  <img src="docs/img/screens/06-summaries.png" width="200" alt="Spending by category">
  <img src="docs/img/screens/13-budget.png" width="200" alt="The Categories page with the group budget">
</p>

### Travel

- **Many currencies.** Enter a cost in any currency. Balances stay in the group currency. The rate of the expense date is used, or one you set by hand. Rates read from the group currency first, such as "1 EUR = 1.085 USD"; tap to flip them. Offline, the last saved rate is used and marked as provisional until sync.
- **Receipt photos.** Attach photos as proof. Each photo is made smaller on your phone, and its location and other metadata are removed before it is sent.
- **Offline and installable.** Install Balance from the browser to your home screen. It opens with no network. Other phones see your changes within seconds of a sync, with no reload.

<p align="center">
  <img src="docs/img/screens/10-offline.png" width="200" alt="An expense saved offline, waiting to sync">
</p>

### Trust

- **Activity log and undo.** See who changed what, and when, or only your own changes. Undo a change with one tap. The undo is a new entry, so the history is never rewritten. If two people edit the same thing offline, both versions are kept, and you can compare them side by side.
- **Export and import.** Export a spreadsheet (CSV), a printable summary (PDF), or a full copy (JSON). The full copy restores to a new group. Bring in a Splitwise or Settle Up export, with a preview before anything is saved.

<p align="center">
  <img src="docs/img/screens/05-activity.png" width="200" alt="The activity log with undo">
  <img src="docs/img/screens/11-export.png" width="200" alt="Export and import">
</p>

### Privacy

- **Group link, no sign up.** A random 128-bit token in the link is the only key. The server stores only its hash, and the token never appears in a request address. Add a PIN to guard against a leaked link. Make a new link at any time to cut off the old one.
- **Optional passkey account.** It locks your name and payment details, so only you can change them. No email and no password.
- **No email, no analytics, no ads.** Daily use has no paywall. Delete a group whenever you like, and everything goes.
- **Light and dark.** The app follows your phone's light or dark setting, and the start page has a switch.

### Good to know

| Topic | What to expect |
|---|---|
| Receipt reading | The default reader, "On-device OCR", runs on your phone, so the photos are processed on the device. It reads English only. The first scan downloads the reader once, about 21 MB. A weak phone uses a smaller, less exact reader of about 7 MB. A long receipt can take tens of seconds a photo. |
| Server reading | The person who runs your server can turn on an optional server reader, "External LLM": the hosted Claude API of Anthropic. Then the photos are uploaded to the server and sent on to Anthropic. You choose it for each scan. |
| Keeping photos | Optional. "Keep the photos with the expense" uploads them and stores them on the server with the expense, where the group can view them later. |
| Docker deploy | The Docker files have not yet been built or run by the project. Expect to fix small things on the first build. See the [operator guide](deploy/README.md). |
| Encryption | Group data is not end-to-end encrypted. The server holds it so that phones can sync. Members and the person who runs the server can read it. [Privacy](docs/06-privacy.md) lists what is stored. |

## How it works

Every change is an event, and events are never edited or deleted. Balances come from replaying the log, on the phone and on the server. The same log gives the activity log with undo, offline sync, and correct history when people move in or out. The [developer guide](docs/developer-guide.md) explains it with a diagram, and lists the tech stack.

## Security and contributing

Report a security problem privately, as [SECURITY.md](SECURITY.md) says. For changes, read [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Balance is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE). You may use, change and share it for any noncommercial purpose; commercial use needs separate permission from the author.
