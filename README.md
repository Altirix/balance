# Balance

Split bills with a link. No accounts. No ads. Works offline.

**Status:** milestones M0 to M5 are done. The deploy files and the GPU scan overlay were never run: see [deploy/README.md](deploy/README.md). No model was tested on a real receipt photo.

```mermaid
flowchart LR
    A["Create group"] --> B["Share group link"]
    B --> C["Add expenses"]
    C --> D["See fewest transfers"]
    D --> E["Settle with one tap"]
```

## Features

```mermaid
mindmap
  root((Balance))
    Access
      F01 Group link
      F10 Offline PWA
      F16 Privacy
    Money
      F02 Simplification
      F03 Flexible splits
      F12 Partial settlements
      F11 Payment links
    Household
      F05 Recurring bills
      F06 Dynamic roster
      F07 Presets
      F15 Summaries
    Travel
      F04 Currencies
      F09 Attachments
      F14 Receipt scan
    Trust
      F08 Log and rollback
      F13 Export and import
```

## Documents

| # | Document | Question it answers |
|---|---|---|
| 00 | [Decisions](docs/00-decisions.md) | What did we decide, and which terms do we use? |
| 01 | [Features](docs/01-features.md) | What do we build, and when is each feature done? |
| 02 | [Architecture](docs/02-architecture.md) | Which parts exist, and how do they talk? |
| 03 | [Data model](docs/03-data-model.md) | Which data and events exist? |
| 04 | [Algorithms](docs/04-algorithms.md) | How do we calculate money? |
| 05 | [User flows](docs/05-user-flows.md) | What does the user see and do? |
| 06 | [Roadmap](docs/06-roadmap.md) | In which order do we build, and who builds what? |
| 07 | [Privacy](docs/07-privacy.md) | What do we promise, and how do we enforce it? |
| 08 | [Orchestrator handoff](docs/08-handoff.md) | Where is the work, and how does a new orchestrator continue? |
| 09 | [Application architecture](docs/09-application-architecture.md) | How is the application built, as the code stands today? |

## Phases

```mermaid
flowchart LR
    M0["M0 Foundation"] --> M1["M1 Core"]
    M1 --> M2["M2 Household"]
    M2 --> M3["M3 Travel"]
    M3 --> M4["M4 Switch and settle"]
    M4 --> M5["M5 Smart"]
```

## One idea holds it together

Each change is an immutable event. One event log gives three features.

```mermaid
flowchart TD
    L[("Event log")] --> A["F08 Activity log and rollback"]
    L --> B["F10 Offline sync"]
    L --> C["F06 Correct history when the roster changes"]
```
