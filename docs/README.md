# Balance documentation

The documentation has three parts, in the order most people need them.

| Part | For | Start here |
|---|---|---|
| 1. Use it | Anyone who got a group link, or wants to split bills | [User guide](guide/README.md) |
| 2. Run it | The person who runs a Balance server | [Operator guide](../deploy/README.md) |
| 3. Build on it | Developers: how Balance is built | [Developer guide](developer-guide.md) |

## The documents

### Use it

| Document | Question it answers |
|---|---|
| [User guide](guide/README.md) | How do I join a group, add expenses, scan receipts, and settle up? It starts with a quick start. |
| [06 Privacy](06-privacy.md) | What is stored, who can read it, and what leaves the server? |

### Run it

| Document | Question it answers |
|---|---|
| [Operator guide](../deploy/README.md) | How do I start a server with Docker Compose and create the first group? Then the reference: settings, receipt readers, backups, limits, and errors. |
| [NixOS module](https://github.com/Altirix/nix-packages/tree/HEAD/balance) | How do I run Balance on NixOS? It lives in the Altirix/nix-packages repository. |

### Build on it

These documents describe how Balance is built. Read the [developer guide](developer-guide.md) first.

| Document | Question it answers |
|---|---|
| [Developer guide](developer-guide.md) | What is where, how do I run it and test it, and where do I start reading? |
| [00 Decisions](00-decisions.md) | Which rules and choices does everything else follow? What does each term mean? |
| [01 Features](01-features.md) | What can Balance do, and how do we know a feature works? |
| [02 Architecture](02-architecture.md) | How is the system built, and how do the parts talk? |
| [03 Data model](03-data-model.md) | Which events and tables hold the data? Which rules must stay true? |
| [04 Algorithms](04-algorithms.md) | How do splits, rounding, currency, simplification, and import work? |
| [05 User flows](05-user-flows.md) | What does each screen do, flow by flow? |
| [06 Privacy](06-privacy.md) | What do we promise, and how do we enforce it? |
| [Security reviews](reviews/README.md) | Which weaknesses did the reviews find, and are they fixed? |
| [Contributing](../CONTRIBUTING.md) | What does a change need before review? |

The folder `img/` holds the wireframes of the flows (`img/wf-*.svg`) and the screenshots (`img/screens/`).
New to the terms? The glossary is in [00 Decisions](00-decisions.md), section 1.
