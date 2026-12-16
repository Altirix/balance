# Balance documentation

This folder describes what Balance does, how it works, and how it protects your data.
New to the terms? The glossary is in [00 Decisions](00-decisions.md), section 2.

## 1. The documents

| Document | Question it answers |
|---|---|
| [00 Decisions](00-decisions.md) | Which rules and choices does everything else follow? What does each term mean? |
| [01 Features](01-features.md) | What can Balance do, and how do we know a feature works? |
| [02 Architecture](02-architecture.md) | How is the system built, and how do the parts talk? |
| [03 Data model](03-data-model.md) | Which events and tables hold the data? Which rules must stay true? |
| [04 Algorithms](04-algorithms.md) | How do splits, rounding, currency, simplification, and import work? |
| [05 User flows](05-user-flows.md) | What does a person see and do, screen by screen? |
| [06 Privacy](06-privacy.md) | What do we promise, and how do we enforce it? |
| [Security reviews](reviews/README.md) | Which weaknesses did the reviews find, and are they fixed? |
| [Operator guide](../deploy/README.md) | How do I run my own instance? |

The folder `img/` holds the wireframes that the flows use (`img/wf-*.svg`) and the screenshots of the README (`img/screens/`).

## 2. Who reads what

| You are | Read first | Then read |
|---|---|---|
| A user who wants to know what the app does | [01 Features](01-features.md) | [05 User flows](05-user-flows.md), [06 Privacy](06-privacy.md) |
| A user who asks "is my data safe?" | [06 Privacy](06-privacy.md) | [Security reviews](reviews/README.md) |
| An operator who hosts Balance | [Operator guide](../deploy/README.md) | [06 Privacy](06-privacy.md), [Security reviews](reviews/README.md) |
| A developer who joins the project | [00 Decisions](00-decisions.md) | [02 Architecture](02-architecture.md), [03 Data model](03-data-model.md), [04 Algorithms](04-algorithms.md) |
| A developer who changes money logic | [04 Algorithms](04-algorithms.md) | [03 Data model](03-data-model.md) |

## 3. Rules for these documents

| Rule | Detail |
|---|---|
| Source of truth | For behaviour, the code. For intent, [00 Decisions](00-decisions.md). When a document disagrees with either, fix the document. |
| One owner per fact | Each fact lives in one document. Others link to it. |
| Style | Short plain sentences, active voice, tables before prose. No em dashes. |
| Check | `pnpm --filter @balance/tools-docs lint:docs` checks sentence length, Mermaid diagrams, em dashes, and release wording. |
