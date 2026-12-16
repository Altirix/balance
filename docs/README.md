# Balance documentation

The documentation has three parts, in the order most people need them.

| Part | For | Start here |
|---|---|---|
| 1. Use it | Anyone who got a group link, or wants to split bills | [User guide](guide/README.md) |
| 2. Run it | The person who runs a Balance server | [Operator guide](../deploy/README.md) |
| 3. Build on it | Developers: how Balance is built | [Developer guide](guide/developer-guide.md) |

## The documents

### Use it

| Document | Question it answers |
|---|---|
| [User guide](guide/README.md) | How do I join a group, add expenses, scan receipts, and settle up? It starts with a quick start. |

### Run it

| Document | Question it answers |
|---|---|
| [Operator guide](../deploy/README.md) | How do I start a server with Docker Compose and create the first group? Then the reference: settings, receipt readers, backups, limits, and errors. |
| [NixOS module](https://github.com/Altirix/nix-packages/tree/HEAD/balance) | How do I run Balance on NixOS? It lives in the Altirix/nix-packages repository. |

### Build on it

These documents describe how Balance is built. Read the [developer guide](guide/developer-guide.md) first.

| Document | Question it answers |
|---|---|
| [Developer guide](guide/developer-guide.md) | What is where, how do I run it and test it, and where do I start reading? |
| [Board vs app](design/design-map.md) | How does each screen of the app compare with its board on the design canvas? |
| [Contributing](../CONTRIBUTING.md) | What does a change need before review? |

The screenshots of the README and the user guide come from `design/app/`, taken by e2e spec 49. The folder `img/screens/` still holds the Pay, Offline, Export and Recurring shots until spec 49 covers those screens.
