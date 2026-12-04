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
