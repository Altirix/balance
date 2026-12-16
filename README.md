# Balance

Split bills with a link. No accounts. No ads. Works offline.

<p align="center">
  <img src="docs/img/screens/01-group-home.png" width="190" alt="Group balances and the fewest transfers">
  <img src="docs/img/screens/02-add-expense.png" width="190" alt="Add an expense">
  <img src="docs/img/screens/03-split-editor.png" width="190" alt="The split editor with percents">
  <img src="docs/img/screens/04-settle-up.png" width="190" alt="Settle up with a part payment">
</p>

Balance is a web app for sharing costs with friends, family, and flatmates. You make a group, share one link, and everyone adds what they paid. Balance shows who owes whom, with the fewest payments. It installs on a phone like an app and keeps working with no signal.

Balance is free software. You run it on your own server, or use a server that someone you trust runs.

| You want to | Go to |
|---|---|
| See what it does | [Features](#features) below |
| Try it on your computer | [Run it locally](#run-it-locally) |
| Host it for your group | [Operator guide](deploy/README.md) |
| Know what is stored and who can read it | [Privacy](docs/06-privacy.md) |
| Change the code | [Documentation](docs/README.md) and [Contributing](CONTRIBUTING.md) |

## Why Balance

| | |
|---|---|
| **No accounts** | The group link is the key. Open it, pick your name, and you are in. No email, no password, no sign up. |
| **Works offline** | Add expenses on a train or on a plane. They sit safely on your phone and sync when the signal returns. |
| **No ads, no trackers** | The app loads no third-party script and sends no analytics. A build check fails if one slips in. |
| **Exact money maths** | Every amount is a whole number of cents. Shares always add up to the total, down to the last cent. |

## Features

### Splitting

- **Flexible splits.** Split a cost equally, by exact amounts, by percent, by weight, or by item. Shares always add up to the total.
- **Receipt scan.** Take a photo of a receipt and check the items. Then tap names and items to say who had what. Everyone can pick their own lines on their own phone at the same time. Tax and tip are shared in proportion.
- **Guided receipt camera.** Scan a long receipt with the camera in the app. It outlines the paper and says when to hold still or move closer. It takes overlapping photos as you move down.
- **Compare two readings.** Read a receipt on your phone and on the server, then see both side by side. Lines where the readers disagree are marked, and one tap takes either reading.
- **See where each line came from.** Hold the magnifier next to a scanned line to see that spot. The expense keeps a cleaned-up picture of the receipt. It is cut at the totals, so the card slip is left out.

<p align="center">
  <img src="docs/img/screens/07-receipt-assign.png" width="200" alt="Assigning receipt items to members">
  <img src="docs/img/screens/09-expenses.png" width="200" alt="The expense list with currencies and your share">
</p>

### Settling

- **Fewest transfers.** Balance works out the smallest number of payments that clears every debt. The count is exact for groups of up to 20 members.
- **Part payments.** Record any amount, large or small. The balances and the remaining transfers update at once.
- **Pay links.** Tap Pay and your payment app opens with the amount filled in. PayPal, Monzo, Revolut, and Venmo are supported. IBAN and bank details have copy buttons. Balance never touches the money.

<p align="center">
  <img src="docs/img/screens/08-pay.png" width="200" alt="Pay screen with PayPal link and IBAN">
</p>

### Household

- **Recurring bills.** Set rent or the internet once. It posts every week, month, or year. If the server was down, the missed runs post when it is back.
- **Members come and go.** Give a member a last day, archive them, or let them move back in. Old bills and old balances stay as they were.
- **Presets.** Save a split such as 40/60 and apply it in one tap.
- **Summaries and budgets.** See where the money goes by category, by month, and by member. Add your own categories. Set a monthly budget for the group or for one category.

<p align="center">
  <img src="docs/img/screens/12-recurring.png" width="200" alt="Recurring bills for a flat">
  <img src="docs/img/screens/06-summaries.png" width="200" alt="Spending by category">
  <img src="docs/img/screens/13-budget.png" width="200" alt="Monthly budget bars for the group and one category">
</p>

### Travel

- **Many currencies.** Enter a cost in any currency. Balances stay in the group currency. The rate of the expense date is used, or one you set by hand. Offline, the last saved rate is used and marked as provisional until sync.
- **Receipt photos.** Attach photos as proof. Each photo is made smaller on your phone, and its location and other metadata are removed before it is sent.
- **Offline and installable.** Install Balance from the browser to your home screen. It opens with no network. Other phones see your changes within seconds of a sync, with no reload.

<p align="center">
  <img src="docs/img/screens/10-offline.png" width="200" alt="An expense saved offline, waiting to sync">
</p>

### Trust

- **Activity log and undo.** See who changed what, and when. Undo a change with one tap. The undo is a new entry, so the history is never rewritten. If two people edit the same thing offline, the log shows both.
- **Export and import.** Export a spreadsheet (CSV), a printable summary (PDF), or a full copy (JSON). The full copy restores to a new group. Bring in a Splitwise or Settle Up export, with a preview before anything is saved.

<p align="center">
  <img src="docs/img/screens/05-activity.png" width="200" alt="The activity log with undo">
  <img src="docs/img/screens/11-export.png" width="200" alt="Export and import">
</p>

### Privacy

- **Group link, no accounts.** A random 128-bit token in the link is the only key. The server stores only its hash, and the token never appears in a request address. Add a PIN to guard against a leaked link. Make a new link at any time to cut off the old one.
- **No email, no analytics, no ads.** Daily use has no paywall. Delete a group whenever you like, and everything goes.

### Good to know

| Topic | What to expect |
|---|---|
| Receipt reading | The default reader runs on your phone and keeps the photos there. It reads English only. The first scan downloads the reader once, about 21 MB. A weak phone uses a smaller, less exact reader of about 7 MB. A long receipt can take tens of seconds a photo. |
| Server reading | The person who runs your server can turn on an optional server reader. It runs on their own GPU, or on the hosted Claude API of Anthropic. With the hosted choice the photos go to Anthropic, and the app says so before you send. You choose it for each scan. |
| Docker deploy | The Docker files have not yet been built or run by the project. Expect to fix small things on the first build. See the [operator guide](deploy/README.md). |
| Encryption | Group data is not end-to-end encrypted. The server holds it so that phones can sync. Members and the person who runs the server can read it. [Privacy](docs/06-privacy.md) lists what is stored. |

## How it works

```mermaid
flowchart LR
    A["Phone: add expense"] --> B[("Event log on the phone")]
    B --> C["Balances, activity log, undo"]
    B -->|"sync when online"| D[("Event log on the server")]
    D -->|"live update"| E["Other phones"]
```

Every change is an event, and events are never edited or deleted. A new expense, an edit, a payment, a member leaving, and an undo are all events. Each event gets its own ID on the phone. Balances come from replaying the log. That one log gives three features:

- **Activity log with undo.** The log is the history. Undo adds a new event that restores the earlier state.
- **Offline sync.** A phone keeps its events and sends them later. Sending the same event twice makes one copy, so a lost connection never doubles a bill.
- **Correct history.** Roster changes are dated events. A flatmate who leaves in May does not change the bills of March.

The [architecture](docs/02-architecture.md) document has the details.

## Run it locally

You need Node 22 or newer and pnpm 10. Install the dependencies:

```bash
pnpm install
```

Run the unit tests:

```bash
pnpm test
```

Run the end-to-end tests. They build the web app, start the API on an in-memory database, and drive two browser phones:

```bash
pnpm --filter @balance/e2e exec playwright test --trace off
```

### Start the app

The development API needs a PostgreSQL database (version 17 is used in the stack). It reads its settings from the environment, not from a file. The web dev server sends `/v1` requests to port 3000.

Start the API in one terminal. Use your own database address:

```bash
API_ENV=development API_PORT=3000 \
DATABASE_URL=postgres://balance:balance@localhost:5432/balance \
OBJECT_STORAGE_DRIVER=memory LIMITS_FILE=../../config/limits.json \
pnpm --filter @balance/api dev
```

Start the web app in a second terminal, then open the address it prints:

```bash
pnpm --filter @balance/web dev
```

`API_ENV=development` accepts the example passwords and the in-memory file store. Never use it on a server. `config/api.env.example` lists every setting.

To retake the screenshots in this README, run `pnpm screenshots`.

## Host it yourself

The [operator guide](deploy/README.md) has the full checklist: env files, passwords, backups, limits, the operator tool, and the optional server reader.

In short, copy each `config/*.env.example` file to `config/*.env` and set real passwords. Then build and start the stack:

```bash
docker compose -f deploy/compose.yaml build
docker compose -f deploy/compose.yaml up -d
```

On NixOS, use the packages and the NixOS module in [Altirix/nix-packages](https://github.com/Altirix/nix-packages). Its `balance/README.md` explains them.

## Documentation

| Document | What it answers |
|---|---|
| [Decisions and glossary](docs/00-decisions.md) | Which rules and choices does everything else follow? What does each term mean? |
| [Features](docs/01-features.md) | What can Balance do, and how do we know each feature works? |
| [Architecture](docs/02-architecture.md) | How is the system built, and how do the parts talk? |
| [Data model](docs/03-data-model.md) | Which events and tables hold the data? |
| [Algorithms](docs/04-algorithms.md) | How do splits, rounding, currency, and simplification work? |
| [User flows](docs/05-user-flows.md) | What does a person see and do, screen by screen? |
| [Privacy](docs/06-privacy.md) | What do we promise, and how is it enforced? |
| [Security reviews](docs/reviews/README.md) | What did the reviews find, and is it fixed? |
| [Operator guide](deploy/README.md) | How do I run my own instance? |

## Tech stack

| Part | Built with |
|---|---|
| Language and repository | TypeScript in a pnpm workspace |
| Web app | React and Vite, installable (PWA). Dexie (IndexedDB) is the store on the device. |
| Receipt reader on the device | PaddleOCR on ONNX Runtime Web (WebAssembly), with Tesseract.js as the fallback |
| API | Hono on Node |
| Data | PostgreSQL with Drizzle for events. S3-compatible storage for photos. |
| Worker | Recurring bills, exchange rates, clean up |
| Web server | Caddy |
| Tests | Vitest, fast-check, and Playwright |

## Security and contributing

Report a security problem privately, as [SECURITY.md](SECURITY.md) says. For changes, read [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Balance is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE). You may use, change and share it for any noncommercial purpose; commercial use needs separate permission from the author.
