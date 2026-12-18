# Contributing

Thank you for helping. This page lists what a change needs before review.

## Before you start

- Read the [developer guide](docs/guide/developer-guide.md). It says what is where and how to run and test it.
- For a large change, open an issue first, so that we can agree on the approach.
- Follow the [testing rules](docs/guide/testing-rules.md). Test behaviour, not implementation, and never add a test only to pass CI.
- Report a security problem privately, as [SECURITY.md](SECURITY.md) says. Do not open a public issue for it.

## Set up

You need Node 22 (see `.nvmrc`) and pnpm 10. The [developer guide](docs/guide/developer-guide.md#3-run-it-locally) shows how to run the app.

```bash
pnpm install
```

## Checks

CI runs these. Run them before you open a pull request:

| Check                                | Command                                                                                                       |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Format                               | `pnpm format:check` (fix with `pnpm format`)                                                                  |
| Lint                                 | `pnpm lint`                                                                                                   |
| Types                                | `pnpm typecheck`                                                                                              |
| Unit tests, privacy guards, layering | `pnpm test`                                                                                                   |
| Docs                                 | `pnpm --filter @balance/tools-docs lint:docs`                                                                 |
| Migrations match the schema          | `pnpm --filter @balance/api db:generate` writes no new file                                                   |
| Migrations on real Postgres          | See the [developer guide](docs/guide/developer-guide.md#93-tests-that-guard-upgrades), section 9.3            |
| End-to-end tests                     | `pnpm --filter @balance/e2e exec playwright test --trace off`                                                 |
| Third-party requests                 | `pnpm --filter @balance/web build`, then `pnpm --filter @balance/tools-ci audit:requests --dir apps/web/dist` |
| Coverage floor, flaky tests          | `pnpm test:coverage`                                                                                          |
| Dead code                            | `pnpm knip`                                                                                                   |
| Duplication                          | `pnpm duplication`                                                                                            |
| Bundle size                          | `pnpm --filter @balance/web build`, then `pnpm --filter @balance/tools-ci bundle-size`                        |

A pull request merges green. It may merge past a red check only when that check also fails on `main` for the same screens and the pull request touches none of them. `pnpm ci:red-vs-main --pr <number>` (and the `red-vs-main` job of a red run) says whether that holds. See section 10.9 of the [developer guide](docs/guide/developer-guide.md#109-merging-past-red-checks).

Run one package with `pnpm vitest run --project @balance/core`. Section 10 of the [developer guide](docs/guide/developer-guide.md#10-code-quality-checks) explains each quality check, and section 11 the release.

## Rules that the checks enforce

| Rule                                                          | Where it is explained                                                                             |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `packages/core` stays pure: no I/O, no clock, no random       | [Developer guide](docs/guide/developer-guide.md), section 2, and `tools/ci/test/layering.test.ts` |
| Money is integer minor units, never a float                   | `packages/core/src/money`                                                                         |
| Events are never changed or deleted. A change is a new event. | `packages/schema/src/events`                                                                      |
| No analytics, ads, trackers, or third-party origins           | `tools/ci/privacy-guards.config.json`                                                             |
| Docs: short plain sentences, no em dashes, valid Mermaid      | `tools/docs/docs-lint.config.json`                                                                |
| Every screen has a design board, or is listed as a gap        | [Design map](docs/design/design-map.md)                                                           |

A new event field or event type needs a schema change in `packages/schema` and a test. Old events must still fold.

A database change needs a new migration. Never edit one that is on `main`. Read the rules in the [developer guide](docs/guide/developer-guide.md#9-changing-the-database-schema), section 9.

## Licence

Balance is under the [PolyForm Noncommercial License 1.0.0](LICENSE). By sending a change, you agree that it is published under the same licence.
