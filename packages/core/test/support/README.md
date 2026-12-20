# Test support

Shared fast-check generators for `packages/core` tests.

| Name | What it generates |
|---|---|
| `currencyCode` | Known code, mostly GBP, EUR, USD, JPY, KWD |
| `amountMinor` | Safe integer in range: small, boundary, large, both signs |
| `positiveAmount`, `negativeAmount`, `nonZeroAmount` | Signed variants of `amountMinor` |
| `moneyArb`, `moneyIn(code)` | Valid `Money`, any or fixed currency |
| `memberIds(min, max)`, `shuffledMemberIds` | Unique IDs, 1 to 25, random order |
| `weights(n)`, `weightedMembers` | Weights with zeros and sum above 0 |
| `percentBasisPoints(n)`, `percentSplit` | Basis points that sum to exactly 10000 |
| `activePeriods`, `roster` | Inclusive join and leave dates, no overlap |
| `balanceVector(n)`, `zeroSumBalances` | Balances that sum to exactly 0 |
| `expenseLike` | Total, payers and shares that sum to the total |

Use `fcParams()` from `fc-config.ts` in `fc.assert`.
To reproduce a failure, copy the seed from the report. Run `FC_SEED=123 pnpm vitest run`.
Set `FC_NUM_RUNS=5000` to search harder.

## Group history (`group-history.ts`)

Builds a whole valid event log for one group, then projects it.
Every event is parsed with the schema and stamped like the server does.
Shares come from core `computeShares`. A failure prints the plan, so you can replay it.

| Name | What it generates |
|---|---|
| `historyPlan`, `historyPlanOf(steps, members)` | Plain data: 2 to 8 members with join and leave dates, then steps |
| `historyStep` | One step: expense, update, delete, restore, rate confirm, settlement, rollback, member change |
| `expenseSpec`, `refundableExpenseSpec` | Recipe for an expense. All five split methods, or four without item |
| `settleSpec` | Recipe for a settlement. About half are a part of what a debtor owes |
| `groupHistory`, `groupHistoryOf(steps, members)` | `{ plan, events, state, memberIds }` built from a plan |

Helpers: `HistoryBuilder` appends events to a log. `planStep` turns a step into an event.
`buildExpense`, `buildSettlement` and `refundPayload` make payloads. Integration tests live in `test/integration`.

## Whole-state checks (`state-invariants.ts`, `entity-history.ts`)

Test-only checks, moved out of `src` because no production path runs them.
`validateStateInvariants(state)` checks every record of a folded state and the whole-state rules
(I17, I22, I27, I29). `entityHistory(events, id)` and `entityAtVersion` read one entity's
versions from a log.
