# Writing rules for the human docs

These rules were in `docs/README.md` (sections "Who reads what" and "Rules for these documents") and in `docs/00-decisions.md` (section "Document rules"). The owner asked to keep them out of the human docs.

## The main rule

`docs/`, `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `deploy/README.md`, and the other READMEs are for human readers who want to use, run, or build on Balance. Process, plans, lessons, review history, open to-do items, and notes go in `claude/`. No human doc links into `claude/`.

Do not leak writer's thoughts into the docs:

- No instructions about how to write or keep the documents ("fix the document", "one owner per fact").
- No milestones, work units, review rounds, "the owner asked", "follow-up fix", "lesson", "was tested and not adopted", "unproven", or talk about assistants, agents, or models that build the project.
- No diary rationale ("we first tried X"). State the rule and its reason.
- A limit that a user or operator must know stays, stated plainly (for example in a "Known limits" table), not as a work log.
- Stable IDs (D37, F15-A9, I27, O3, finding IDs such as T1) stay. Code comments and tests cite them.

## Source of truth

| Topic              | Rule                                                                            |
| ------------------ | ------------------------------------------------------------------------------- |
| Behaviour          | The code is the truth. When a doc disagrees with the code, fix the doc.         |
| Intent             | `docs/00-decisions.md`. When a doc disagrees with it about intent, fix the doc. |
| One owner per fact | Each fact lives in one document. Others link to it.                             |
| Words on screen    | The user guide quotes the app's own words. They live in `apps/web/src/i18n`.    |

## Style

| Rule        | Value                                                                                                     |
| ----------- | --------------------------------------------------------------------------------------------------------- |
| Language    | Plain English with short sentences, loosely ASD-STE100. At most 20 words a sentence (the lint checks it). |
| Voice       | Active. One instruction for each sentence.                                                                |
| Terms       | Use the glossary terms of `docs/00-decisions.md` section 1. One word, one meaning.                        |
| Layout      | Tables and diagrams before prose. Mermaid in Markdown. SVG wireframes in `docs/img/`.                     |
| Punctuation | No em dashes.                                                                                             |

## Check

`pnpm --filter @balance/tools-docs lint:docs` checks sentence length, Mermaid diagrams, em dashes, and release wording (banned claims and the required privacy statement, in `tools/docs/docs-lint.config.json`). It does not check links: check relative links by hand.

## Who reads what

The docs index (`docs/README.md`) has the three parts. This is the reading order behind it.

| Reader                               | Read first                  | Then read                                    |
| ------------------------------------ | --------------------------- | -------------------------------------------- |
| A person who got a group link        | User guide, quick start     | The parts of the user guide they need        |
| A person who asks "is my data safe?" | User guide, "Good to know"  | 06 Privacy, security reviews                 |
| An operator who hosts Balance        | Operator guide, quick start | 06 Privacy, security reviews                 |
| A developer who joins the project    | Developer guide             | 00 Decisions, 02 Architecture, 03 Data model |
| A developer who changes money logic  | 04 Algorithms               | 03 Data model                                |

## Section numbers

Other files cite sections by number ("00 Decisions, section 1", "02 Architecture section 12"). When a section is removed or added, grep docs, code comments, tests, and `claude/` for "section" and fix each reference.
