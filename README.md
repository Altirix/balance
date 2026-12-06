# Balance

Split bills with a link. No accounts. No ads. Works offline.

<p align="center">
  <img src="docs/img/screens/01-group-home.png" width="190" alt="Group balances and the fewest transfers">
  <img src="docs/img/screens/02-add-expense.png" width="190" alt="Add an expense">
  <img src="docs/img/screens/03-split-editor.png" width="190" alt="The split editor with percents">
  <img src="docs/img/screens/04-settle-up.png" width="190" alt="Settle up with a part payment">
</p>

Balance is a web app for sharing costs with friends, family, and flatmates. You make a group, share one link, and everyone adds what they paid. Balance shows who owes whom, with the fewest payments. It installs on a phone like an app and keeps working with no signal.

## Why Balance

| | |
|---|---|
| **No accounts** | The group link is the key. Open it, pick your name, and you are in. No email, no password, no sign up. |
| **Works offline** | Add expenses on a train or on a plane. They sit safely on your phone and sync when the signal returns. |
| **No ads, no trackers** | The app loads no third-party script and sends no analytics. A build check fails if one slips in. You can host it yourself. |
| **Exact money maths** | Every amount is a whole number of cents. Shares always add up to the total, down to the last cent. |

## Features

### Splitting

- **Flexible splits (F03).** Split a cost equally, by exact amounts, by percent, by weight, or by item. Rounding uses the largest remainder method, so the shares always add up to the total.
- **Receipt scan and item assign (F14).** Take a photo of a receipt, check the items, then tap names and items. Everyone can pick their own lines on their own phone at the same time. Tax and tip are shared in proportion.
- **Guided receipt camera.** Scan a long receipt with the camera in the app. It outlines the paper, says when to hold still or move closer, and takes overlapping photos as you move down. The photos stay on your phone.
- **Compare two readings of a receipt.** Read it on your phone and on the server, then see both side by side. Lines where the readers disagree are marked in the review. One tap takes either reading. The photos go to the server only after you read where they go and tap.
- **See where each line came from.** Hold the magnifier next to a scanned line to peek at that spot on the receipt. A viewer shows the original photo, the flattened picture the reader read, and all photos joined. The expense keeps the flattened picture. It is cut at the totals, so the card slip is left out. Every member can peek after sync. The original photos are not kept unless you ask.

<p align="center">
  <img src="docs/img/screens/07-receipt-assign.png" width="200" alt="Assigning receipt items to members">
  <img src="docs/img/screens/09-expenses.png" width="200" alt="The expense list with currencies and your share">
</p>

### Settling

- **Fewest transfers (F02).** Balance works out the smallest number of payments that clears every debt. The count is exact for groups of up to 20 members.
- **Part payments (F12).** Record any amount, large or small. The balances and the remaining transfers update at once.
- **Pay links (F11).** Tap Pay and your payment app opens with the amount filled in. PayPal, Monzo, Revolut, and Venmo are supported. IBAN and bank details have copy buttons. Balance never touches the money. It only helps you send it.

<p align="center">
  <img src="docs/img/screens/08-pay.png" width="200" alt="Pay screen with PayPal link and IBAN">
</p>

### Household

- **Recurring bills (F05).** Set rent or the internet once. It posts every week, month, or year. If the server was down, the missed runs post when it is back.
- **Dynamic roster (F06).** People move in and out. Give a member a last day, archive them, or let them move back in. Old bills and old balances stay as they were.
- **Presets (F07).** Save a split such as 40/60 and apply it in one tap.
- **Summaries (F15).** See where the money goes by category, by month, and by member, for any date range. Add your own categories, such as Surf lessons. Set a monthly budget for the group or one category.

<p align="center">
  <img src="docs/img/screens/12-recurring.png" width="200" alt="Recurring bills for a flat">
  <img src="docs/img/screens/06-summaries.png" width="200" alt="Spending by category">
  <img src="docs/img/screens/13-budget.png" width="200" alt="Monthly budget bars for the group and one category">
</p>

### Travel

- **Many currencies (F04).** Enter a cost in any currency. Balances stay in the group currency. The rate of the expense date is used, and you can set one by hand. Offline, the last saved rate is marked as provisional and replaced after sync.
- **Receipt photos (F09).** Attach photos as proof. Each photo is made smaller and stripped of location and other metadata on your phone before it is sent.
- **Offline and installable (F10).** Install Balance from the browser to your home screen. It opens with no network, and other phones see your changes within seconds of a sync, with no reload.

<p align="center">
  <img src="docs/img/screens/10-offline.png" width="200" alt="An expense saved offline, waiting to sync">
</p>

### Trust

- **Activity log and undo (F08).** See who changed what, and when. Undo a change with one tap. The undo is a new entry, so the history is never rewritten. If two people edit the same thing offline, the log shows both and says so.
- **Export and import (F13).** Export as a spreadsheet (CSV), a printable summary (PDF), or a full copy (JSON). The full copy restores to a new group. Bring in a Splitwise or Settle Up export. You see a preview before anything is saved.

<p align="center">
  <img src="docs/img/screens/05-activity.png" width="200" alt="The activity log with undo">
  <img src="docs/img/screens/11-export.png" width="200" alt="Export and import">
</p>

### Privacy

- **Group link, no accounts (F01).** A random 128-bit token in the link is the only key. The server stores only its hash, and the token never appears in a request address. Add a PIN to guard against a leaked link. Make a new link at any time to cut off the old one.
- **Privacy and ad-free guarantee (F16).** No email, no analytics, no ads, and no paywall on daily use. Delete a group whenever you like, and everything goes.

### Good to know

- **Receipt scanning** reads the photo on your own device and works in English only for now. The first scan downloads the reader, about 21 MB, once. On a phone a long receipt can take tens of seconds a photo. A weak phone uses a smaller, less exact reader (about 7 MB). The person who runs your server can turn on an optional server scan. It reads long receipts better and takes several photos of one receipt. It runs on their own GPU, or on the hosted Claude API of Anthropic. With the hosted choice the photos go to Anthropic, and the app says so before you send. You always choose it for each scan. Reading on your device is the default and keeps the photos on your phone.
- **The Docker deploy files** have not been run by the project yet. They are checked and documented, but expect to fix small things on the first build. See [deploy/README.md](deploy/README.md).
- **Not end-to-end encrypted.** The server holds the group data so that phones can sync. Members of a group and the person who runs the server can read it. [Privacy](docs/06-privacy.md) lists exactly what is stored.

## How it works

```mermaid
flowchart LR
    A["Phone: add expense"] --> B[("Event log on the phone")]
    B --> C["Balances, activity log, undo"]
    B -->|"sync when online"| D[("Event log on the server")]
    D -->|"live update"| E["Other phones"]
```

One idea holds it together: every change is an event, and events are never edited or deleted. A new expense, an edit, a payment, a member leaving, and an undo are all events. Each has its own ID made on the phone. Balances come from replaying the log. That one log gives three features:

- **Activity log with undo.** The log is the history. Undo adds a new event that restores the earlier state.
- **Offline sync.** A phone keeps its events and sends them later. Sending the same event twice makes one copy, so a lost connection never doubles a bill.
- **Correct history.** Roster changes are dated events. A flatmate who leaves in May does not change the bills of March.

## Run it

Balance needs Node 22 or newer and pnpm.

Install the dependencies:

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

Start the web app in development. It sends `/v1` requests to an API on `localhost:3000`:

```bash
pnpm --filter @balance/web dev
```

Start that API in a second terminal. It reads its settings from the environment, and `config/api.env.example` lists them:

```bash
pnpm --filter @balance/api dev
```

Retake the screenshots in this README:

```bash
pnpm screenshots
```

### Host it yourself

The operator guide in [deploy/README.md](deploy/README.md) has the full checklist. It covers env files, passwords, backups, limits, and the optional receipt scan.

In short, copy each `config/*.env.example` file to `config/*.env` and set real passwords. Then build and start the stack:

```bash
docker compose -f deploy/compose.yaml build
```

```bash
docker compose -f deploy/compose.yaml up -d
```

On NixOS, use the packages and the NixOS module in [Altirix/nix-packages](https://github.com/Altirix/nix-packages). Its `balance/README.md` explains them.

## Documentation

Start at [docs/README.md](docs/README.md). The main documents:

| Document | What it answers |
|---|---|
| [Decisions](docs/00-decisions.md) | Which rules and choices does everything else follow? |
| [Features](docs/01-features.md) | What can Balance do, and how do we know each feature works? |
| [Architecture](docs/02-architecture.md) | How is the system built, and how do the parts talk? |
| [Data model](docs/03-data-model.md) | Which events and tables hold the data? |
| [Algorithms](docs/04-algorithms.md) | How do splits, rounding, currency, and simplification work? |
| [User flows](docs/05-user-flows.md) | What does a person see and do, screen by screen? |
| [Privacy](docs/06-privacy.md) | What do we promise, and how is it enforced? |
| [Security reviews](docs/reviews/README.md) | What did independent reviews find, and is it fixed? |
| [Operator guide](deploy/README.md) | How do I run my own instance? |

## Tech stack

TypeScript in a pnpm workspace. React and Vite for the installable web app. Dexie (IndexedDB) is the on-device store, and PaddleOCR on ONNX Runtime Web (WebAssembly) reads receipts, with Tesseract.js as the fallback. Hono on Node is the API. PostgreSQL with Drizzle holds events, S3-compatible storage holds photos, and a small worker handles recurring bills and exchange rates. Caddy serves it all. Tests run on Vitest and Playwright.

## License

Balance is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE). You may use, change and share it for any noncommercial purpose; commercial use needs separate permission from the author.
