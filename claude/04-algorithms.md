# 04 Algorithms

> Part of the developer docs, which describe how Balance is built. Start with the [developer guide](../docs/guide/developer-guide.md). To use the app, read the [user guide](../docs/guide/README.md).

This document specifies the money algorithms in `packages/core` (D17).
Client and server run the same code. All results must be identical on both.
Decisions and terms are in [00 Decisions](00-decisions.md).

## Contents

1. [Money representation](#1-money-representation)
2. [Split methods](#2-split-methods)
3. [Item split with tax, tip, discount](#3-item-split-with-tax-tip-discount)
4. [Currency conversion](#4-currency-conversion)
5. [Balance computation](#5-balance-computation)
6. [Roster](#6-roster)
7. [Debt simplification](#7-debt-simplification)
8. [Recurring schedule maths](#8-recurring-schedule-maths)
9. [Property tests](#9-property-tests)
10. [Splitwise import](#10-splitwise-import)
11. [Settle Up import](#11-settle-up-import)
12. [Categories and summaries](#12-categories-and-summaries)

### Global rules

| # | Rule |
|---|---|
| G1 | All money values are integers in minor units (D09). |
| G2 | No function in `packages/core` uses floating point for money or rates. |
| G3 | Intermediate products use `bigint`. Stored values use safe integers. |
| G4 | Every allocation uses the one function `allocate()` (section 2.1). |
| G5 | Canonical member order is member ID ascending (byte-wise string compare). All tie-breaks use it. |
| G6 | Dates are calendar dates (`YYYY-MM-DD`) in the group time zone. |
| G7 | Every function is pure. Same inputs give the same output on client and server. |

---

## 1. Money representation

### 1.1 Type

```ts
type CurrencyCode = string;            // ISO 4217, three upper-case letters
interface Money {
  amount: number;                      // integer minor units, safe integer
  currency: CurrencyCode;
}
```

### 1.2 Exponents

The exponent is the number of minor-unit digits. The table comes from ISO 4217.

| Currency | Exponent | Display | Minor units |
|---|---|---|---|
| JPY | 0 | 1,000 | 1000 |
| GBP | 2 | 1,000.00 | 100000 |
| EUR | 2 | 12.34 | 1234 |
| USD | 2 | 0.05 | 5 |
| KWD | 3 | 10.000 | 10000 |
| BHD | 3 | 1.250 | 1250 |

### 1.3 Limits and validation

| Check | Rule | Error code |
|---|---|---|
| Integer | `Number.isSafeInteger(amount)` | `MONEY_NOT_INTEGER` |
| Range | `abs(amount) <= 9_999_999_999_999` | `MONEY_OUT_OF_RANGE` |
| Currency | Code is in the core exponent table | `CURRENCY_UNKNOWN` |
| Same currency | Add and compare only with the same code | `CURRENCY_MISMATCH` |

### 1.4 Parse and format

| Step | Rule |
|---|---|
| Parse input | Read the decimal string as digits. Do not use `parseFloat`. |
| Too many decimals | Reject. Example: `12.345` in GBP reads as the problem `precision`. |
| Format | Insert the decimal point at the exponent. Use `Intl.NumberFormat` only for separators. |

---

## 2. Split methods

### 2.1 The allocator (largest remainder, D10)

Every split method reduces to integer weights. One function then makes the shares.

```text
allocate(total: int, members: MemberId[], weights: int[]) -> int[]
  require len(members) == len(weights) >= 1
  require every weight >= 0 and sum(weights) > 0
  sign  = (total < 0) ? -1 : +1
  T     = abs(total)
  W     = sum(weights)
  for each i:
    q[i] = floor(T * weights[i] / W)        // bigint
    r[i] = (T * weights[i]) mod W           // bigint remainder
  L = T - sum(q)                            // 0 <= L < count(weights > 0)
  order = indices sorted by (r[i] descending, members[i] ascending)
  for the first L indices in order: q[i] += 1
  return [sign * q[i] for each i]
```

| Property | Value |
|---|---|
| Sum | `sum(result) == total`, always |
| Tie-break | Equal remainders: lower member ID gets the extra minor unit first (G5) |
| Zero weight | A member with weight 0 gets 0. Its remainder is 0, so it never gets an extra unit. |
| Sign | Negative totals use the mirror of the positive result. |
| Bound | Each share differs from its exact value by less than 1 minor unit. |

### 2.2 Method table

| Method | Input for each participant | Validation | Weights for `allocate()` |
|---|---|---|---|
| equal | Included: yes or no | At least 1 participant | 1 for each participant |
| exact | Amount in minor units | Sum of amounts equals the total. Each amount has the sign of the total, or is 0. | No allocation. Shares are the amounts. |
| percent | Percent with 2 decimals, stored as basis points (1% = 100) | Each value 0 to 10000. Sum equals 10000. | Basis points |
| weight | Weight with up to 3 decimals, stored as thousandths (1.5 = 1500) | Each value 0 to 1,000,000,000. Sum > 0. | Thousandths |
| item | Items, assignments, tax, tip, discount | See section 3 | Section 3 |

### 2.3 Common expense validation

| Rule | Error code |
|---|---|
| Total is not 0 | `EXPENSE_ZERO` |
| At least one participant with a non-zero share | `NO_PARTICIPANTS` |
| Every participant is a member of the group | `UNKNOWN_MEMBER` |
| Payer amounts sum to the total | `PAYERS_SUM_MISMATCH` |
| Each payer amount and each share has the sign of the total, or is 0 | `SIGN_MISMATCH` |

### 2.4 Worked examples

| # | Currency | Total (minor) | Method | Inputs (A, B, C) | Remainders (A, B, C) | Leftover L | Shares (A, B, C) |
|---|---|---|---|---|---|---|---|
| 1 | USD | 10000 | equal | 1, 1, 1 | 1, 1, 1 | 1 | 3334, 3333, 3333 |
| 2 | JPY | 1000 | equal | 1, 1, 1 | 1, 1, 1 | 1 | 334, 333, 333 |
| 3 | KWD | 10000 | equal | 1, 1, 1 | 1, 1, 1 | 1 | 3334, 3333, 3333 |
| 4 | GBP | 125000 | percent | 4000, 6000 (A, B) | 0, 0 | 0 | 50000, 75000 |
| 5 | GBP | 125001 | percent | 4000, 6000 (A, B) | 4000, 6000 | 1 | 50000, 75001 |
| 6 | EUR | 9999 | percent | 5000, 2500, 2500 | 5000, 7500, 7500 | 2 | 4999, 2500, 2500 |
| 7 | EUR | 10000 | weight | 2000, 1000, 1000 | 0, 0, 0 | 0 | 5000, 2500, 2500 |
| 8 | EUR | 10000 | exact | 4000, 3500, 2500 | n/a | n/a | 4000, 3500, 2500 |
| 9 | USD | -10000 | equal (refund) | 1, 1, 1 | 1, 1, 1 | 1 | -3334, -3333, -3333 |

Notes on the examples:

- Example 1: the three remainders are equal. The tie-break gives the extra cent to A (lowest ID).
- Example 5 is the 40/60 preset on 1,250.01. B has the larger remainder, so B gets the extra penny.
- Example 6: A has the largest percent but the smallest remainder. B and C get the 2 extra cents.

### 2.5 Multiple payers

An expense has a list of payers. Each payer line is an exact amount.

| Rule | Value |
|---|---|
| Payer input | Exact amounts. The UI can offer "split equally among payers". It calls `allocate()` with weight 1. |
| Validation | `sum(paid) == total` |
| Independence | Payer lines and share lines are separate. A member can be a payer and not a participant. |

Example: dinner, GBP 90.00, A paid 60.00, B paid 30.00, equal split A, B, C.

| Member | Paid | Share | Effect on balance |
|---|---|---|---|
| A | 6000 | 3000 | +3000 |
| B | 3000 | 3000 | 0 |
| C | 0 | 3000 | -3000 |
| Sum | 9000 | 9000 | 0 |

Example: "split equally among payers" on 90.01 with payers A, B gives 4501, 4500.

### 2.6 Negative expenses and refunds

| Rule | Value |
|---|---|
| Refund | Record a refund as an expense with a negative total. Refund on a saved expense makes one linked to it (2.7). A refund entered on its own before linked refunds keeps working. |
| Sign | All payer lines and shares are 0 or negative. |
| Payer line | The member who received the refund money is the payer. |
| Rounding | `allocate()` mirrors the sign (example 9). A refund of the same size and split cancels the original expense exactly. |
| Mixed signs | Not allowed in one expense. Use two expenses. |

### 2.7 Linked refunds of a saved expense (D39, I29)

Refund on a saved expense makes a new expense with a negative total that names the original in `refund_of`. The original never changes. Core `planRefund` builds it from the state.

| Field of the refund | Value |
|---|---|
| Amount | `-R`. `R` is 1 to what is left: the original amount minus its live refunds. The step offers all that is left. |
| Currency and rate | The original's. In another currency than the group's the rate is stored as an own rate (`manual`), so a later rate update never moves it. Base amounts follow from it (4.3). |
| Title, category | The original's, a sub-category included (D37). Summaries and budgets count the refund in that category and its parent, in the month of the refund date. |
| Date, note | From the step. Today by default. |
| Split | `exact`, with the share lines below. Item lines are not copied: scaling applies to the computed shares. |
| Shares | `allocate(-R)` with each member's weight = their original share minus what live refunds already gave them back. |
| Payers | Who got the money back. Default: `allocate(-R)` with each payer's weight = what they paid minus what live refunds already credited them (the paid amounts when that is 0 for all). The step can pick other members with the Paid by rules. |
| Link | `refund_of` = the original's ID. Never changes. |

Why "what is still to get back": the first refund is the original's shares scaled by `R / amount`. A refund of all that is left gives each member exactly the rest. So a full refund brings every balance back, in one step or after partial ones. A member never gets more than their share back.

| Example: Dinner 100.00, shares A 33.34, B 33.33, C 33.33, paid A 60.00, B 40.00 | Shares | Payers |
|---|---|---|
| Refund 20.00 | A -6.67, B -6.67, C -6.66 | A -12.00, B -8.00 |
| Refund of the rest, 80.00 | A -26.67, B -26.66, C -26.67 | A -48.00, B -32.00 |
| Sum of both | A -33.34, B -33.33, C -33.33 | A -60.00, B -40.00 |

| Rule (I29) | Checked |
|---|---|
| The live refunds of one expense sum to at most its amount | Each create, update, restore, and rollback of a refund or of the original |
| No member gets back more than their share | Same |
| A refund is never refunded; the original has an amount above 0, no link, and the same currency | Same |
| The original is live while it has live refunds; a delete of the original deletes its refunds first, in the same step | Same. The app sends the refund deletes, then the original's. |
| The link never changes | Each update and rollback |
| A `batch.rolled_back` may delete an imported original that has refunds | Not checked: the refunds stay and count |

The activity log hides Rollback when the target version would break one of these rules.

Base amounts in another currency: each refund converts its own total. So two partial refunds can differ from one full refund by 1 minor unit in the base currency.

---

## 3. Item split with tax, tip, discount

Features F03 and F14: item split, tax and tip in proportion, receipt rules, tap-to-assign events, and on-device scan (section 3.10). The service charge split is in section 3.16. Decisions D20, D21, D33. Code: `packages/core/src/split/item.ts`, `packages/core/src/receipt`, `packages/receipt-reader`. Tests: `packages/core/test/split`, `packages/core/test/receipt`, `packages/receipt-reader/test`, `packages/core/test/projection/item-assignment.test.ts`.

### 3.1 Flow

```mermaid
flowchart TD
  S["Scan draft or typed lines"] --> R{"Lines sum to the printed total?"}
  R -- "No" --> X["Typed difference: add an adjustment line, or use the line sum"]
  X --> R
  R -- "Yes" --> E["Expense with item split. Stored as an open receipt while a line has no member"]
  E --> T["Members tap: expense.items_assigned"]
  T --> B{"Every line has a member, no member below 0?"}
  B -- "No" --> O["Open receipt: shares = payer lines, counts 0 in balances (I21)"]
  O --> T
  B -- "Yes" --> D["For each line: allocate(price, assignees, weights)"]
  D --> F["Subtotal s(m) for each member = sum of line parts"]
  F --> G["discount, tax, tip: each allocate(amount, members, s). Service: by its rule (3.16)"]
  G --> H["share(m) = s(m) + discount(m) + tax(m) + service(m) + tip(m)"]
  H --> K["Shares sum to the receipt total. The expense counts."]
```

### 3.2 Inputs and rules

| Input | Type | Rule |
|---|---|---|
| Line price | Integer minor units | Price of the whole line (all units), after any line discount. A negative price is a discount line. |
| Quantity | Integer 1 to 9,999, optional | Display only. Weights carry who had how many. |
| Assignees | Member list, may be empty | Empty while members still assign: the expense is an open receipt (section 3.5). |
| Assignment weight | Integer, default 1 | A member who had 2 of 3 beers gets weight 2. |
| Discount | Integer >= 0 | Receipt-level discount. Spread in proportion to `s(m)` unless `discount_split` says otherwise (section 3.16). |
| Tax | Integer >= 0 | The whole tax of the receipt. The part in tax groups follows the lines (section 3.11). The rest, the untyped tax, is spread in proportion to `s(m)` (D21). |
| Tax included | Boolean | If true, prices already contain tax. The tax line is shown, not added, not spread. |
| Tax code of a line | 1 to 4 letters or digits, optional | Puts the line in the tax group with that code (section 3.11). |
| Tax groups | Up to 8, optional | Code, optional rate, and tax amount of each code (section 3.11). Absent: as before. |
| Coupon of a line | Integer > 0, optional | Display only. Already taken off the price. List price = price + coupon. |
| Service | Integer >= 0, optional | Service charge, or a delivery or booking fee. Spread in proportion to `s(m)` unless the service split says otherwise (section 3.16). Absent in events from before the service field existed means 0. |
| Service split | Optional | `proportional`, `equal`, or `member` with a member ID (section 3.16). Absent means `proportional`. |
| Fees | Optional, 1 to 5 | Named fees (`fees`): each has an optional name, an amount above 0, and its own split rule (section 3.16). A receipt has `fees` or the single service, not both. |
| Tip | Integer >= 0 | Spread in proportion to `s(m)` (D21) unless `tip_split` says otherwise (section 3.16). |
| Total | Integer > 0 | `sum(prices) - discount + tax + service + tip` (tax term is 0 if tax included) (I14). |

| Rule | Value |
|---|---|
| Proportional base | Discount, untyped tax, and tip all use `s(m)`, the item subtotal of each member. So does the service, unless its rule says otherwise (section 3.16). Tax of a group follows its lines (section 3.11). |
| Separate allocation | Each adjustment line has its own `allocate()` call. The UI shows each part for each member. |
| Tie-break | Equal remainders: lower member ID first (G5), as in every `allocate()` call. |
| Fairness bound | Each member part of each adjustment differs from `amount x s(m) / sum(s)` by less than 1 minor unit (P2). |
| Exact sum | The member shares sum to the receipt total, always. |
| Signs | Every share is 0 or more. A refund cannot use the item split (`ITEM_REFUND_UNSUPPORTED`, D31). |
| Discount line | A negative line lowers the subtotal of its members. A member whose subtotal is below 0 (only discount lines) blocks counting (`ITEM_SUBTOTAL_NEGATIVE`). |
| Receipt rules | At least 1 line, total above 0, item sum above 0 (`NO_ASSIGNED_ITEMS`), discount at most the item sum (`ITEM_DISCOUNT_EXCEEDS_ITEMS`), I14 (`RECEIPT_TOTAL_MISMATCH`). They hold for open receipts too. |
| Currencies | Zero-decimal (JPY) and three-decimal (KWD) currencies use the same integer rules. |
| Receipt scan (F14) | The scan fills lines. The same rules apply after the member review (D20). |

### 3.3 Worked receipt (EUR, members A, B, C)

Items:

| Item | Price | Assignees | A | B | C |
|---|---|---|---|---|---|
| Pizza | 1800 | A, B, C | 600 | 600 | 600 |
| Pasta | 1450 | A | 1450 | 0 | 0 |
| Salad | 975 | B | 0 | 975 | 0 |
| Wine | 2400 | B, C | 0 | 1200 | 1200 |
| Subtotal s(m) | 6625 | | 2050 | 2775 | 1800 |

Adjustments (weights 2050, 2775, 1800):

| Line | Amount | A | B | C | Sum |
|---|---|---|---|---|---|
| Discount | -500 | -155 | -209 | -136 | -500 |
| Tax | 490 | 152 | 205 | 133 | 490 |
| Tip | 1200 | 371 | 503 | 326 | 1200 |
| **Share** | **7815** | **2418** | **3274** | **2123** | **7815** |

Check: 6625 - 500 + 490 + 1200 = 7815.

### 3.4 Worked receipt with weights, a discount line, and a service charge (EUR)

Items:

| Item | Price | Assignees (weight) | A | B | C |
|---|---|---|---|---|---|
| Pizza | 1800 | A, B, C | 600 | 600 | 600 |
| Pasta | 1450 | A | 1450 | 0 | 0 |
| Beer, quantity 3 | 1500 | A (2), C (1) | 1000 | 0 | 500 |
| Wine | 2400 | B, C | 0 | 1200 | 1200 |
| Coupon | -300 | A | -300 | 0 | 0 |
| Subtotal s(m) | 6850 | | 2750 | 1800 | 2300 |

Adjustments (weights 2750, 1800, 2300; sum 6850):

| Line | Amount | Exact A | Exact B | Exact C | A | B | C | Sum |
|---|---|---|---|---|---|---|---|---|
| Tax | 490 | 196.72 | 128.76 | 164.53 | 197 | 129 | 164 | 490 |
| Service | 685 | 275 | 180 | 230 | 275 | 180 | 230 | 685 |
| Tip | 500 | 200.73 | 131.39 | 167.88 | 201 | 131 | 168 | 500 |
| **Share** | **8525** | | | | **3423** | **2240** | **2862** | **8525** |

Notes:

- Tax: the floors 196, 128, 164 leave 2 units. The largest remainders are B (0.76) and A (0.72).
- Tip: the floors 200, 131, 167 leave 2 units. The largest remainders are C (0.88) and A (0.73).
- Check: 6850 + 490 + 685 + 500 = 8525.

### 3.5 Unassigned lines: the open receipt (I21)

Several members assign lines on their own phones at the same time (05 User flows g). So the expense must be in the log before every line has a member. D21 says each item needs a member before save. Here "save" means "counts in balances".

| Rule | Value |
|---|---|
| Open receipt | An item split with a line that has no member, or a member whose subtotal is below 0. |
| Stored | Yes. It is a normal expense event, so every phone sees it and can tap. |
| Shares | Exactly the payer lines: same members, amounts, and base amounts. Each member gets `paid - share = 0`. |
| Balances | An open receipt adds 0 to every balance. It does not count until every line has a member. |
| Summaries | Left out (`summarize` skips it). |
| Why not "unassigned lines on the payer" | That would charge nobody and still move balances while people tap. 0 is safer: nobody owes for a line that nobody has. |
| Becomes counted | The fold derives it: when the last line gets a member, the shares become the item split shares. No extra event. |
| Becomes open again | When a tap removes the last member of a line. |
| Fast action | "Split the rest among everyone": one member on each open line for each participant, weight 1 (`splitUnassignedAmong`). No silent assignment. |
| Hostile client | Shares are checked: an open receipt must have shares equal to its payers (I21). A complete one must have the item split shares (I18). Taps carry no shares at all. |

### 3.6 Total mismatch

The printed total and the line sum can differ (a missed line, a misread price).

| Result of `checkReceiptTotal` | Meaning | UI |
|---|---|---|
| `no_stated_total` | The scan could not read a total | Show the line sum |
| `match` | Line sum equals the printed total | Nothing |
| `mismatch` with `difference = stated - computed` | Above 0: lines missing or too low. Below 0: lines too high. | Show the difference and two fixes |

`buildReceiptExpense` refuses a draft with a mismatch (`RECEIPT_TOTAL_MISMATCH`). The expense amount is always the line sum, so the shares sum to it exactly.

### 3.7 Foreign currency receipt

| Step | Rule |
|---|---|
| Total | Converted once: `base_amount = convertMinor(amount, rate)` (section 4.3). |
| Payer and share base amounts | `allocate(base_amount)` in proportion to the original lines. Lines are never converted one by one. |
| After a tap | The fold allocates the share base amounts again from the stored `base_amount`. The rate and the base amount never change. |

### 3.8 Tap-to-assign events

```mermaid
sequenceDiagram
  participant A as Ana's phone
  participant S as Server fold
  participant B as Ben's phone
  A->>S: expense.created (open receipt, version 1)
  S-->>B: live update
  A->>S: items_assigned: Pizza + Ana (base 1)
  B->>S: items_assigned: Pizza + Ben, Wine + Ben (base 1)
  Note over S: Rows merge per line and member. No conflict.
  S-->>A: version 3: Pizza = Ana, Ben. Wine = Ben.
  S-->>B: version 3
```

| Question | Answer |
|---|---|
| Model | Each receipt line has a stable `item_id` inside the expense. `expense.items_assigned` carries rows `(item_id, member_id, weight)`. Weight 0 removes the member. |
| Why not a full-state update | A whole-expense update is last writer wins: two members who tap different lines at once would lose a tap. |
| Why rows per line and member | Two members who tap the same shared line at once both stay on it. Only two rows for the same line and member compete. |
| Merge rule | Last writer wins for each line and member, by server seq. The final state depends only on the last row for each pair, so any order of taps on different pairs gives the same state. |
| Conflict flag | Never set: taps merge. Two taps on the same pair keep the later one, with no notice. |
| Shares | Derived by the fold from the lines (section 3.5). Never taken from the client. Amount, payers, rate, and base amount never change. |
| Expense edited | `expense.updated` replaces the whole state (last writer wins, D07). A tap before it by seq is replaced; the edit gets the conflict flag when it was based on an older version. A tap after it applies to the new lines. |
| Line removed by an edit | A later row for that line changes nothing (stale). The version still moves. |
| Method changed | Rows on an expense that no longer uses the item split change nothing. |
| Deleted expense | Rows change the lines. The expense stays deleted, as with `expense.updated`. A restore shows them. |
| Rollback | `entity.rolled_back` restores a whole earlier version. Later taps apply to it. |
| Rate confirmation | A tap moves the version, so a confirmation planned before it is stale and is planned again (D13). |
| Limits | At most 400 rows in one event (`MAX_ITEM_ASSIGNMENTS_PER_EVENT`), each pair once. At most 200 lines (`MAX_RECEIPT_ITEMS`). |
| Activity log | `assignmentSessions` groups taps of one author on one expense within 10 minutes into one entry. `diffItemAssignments(before, after)` lists, for each member, the lines added, removed, and reweighted. |
| Reference | `test/support/reference-receipt.ts` has its own plain version of the rule. Random programs take the shares of their receipts from it, and the fold checks them. |

### 3.9 Pure API for the screens

| Function | Use |
|---|---|
| `receiptDraftFromScan(scan, { newItemId, negativeLines })` | Scan draft to receipt draft. Each line gets a new item ID and no member. Negative lines go to the receipt discount by default, or stay as lines with `negativeLines: 'lines'`. |
| `checkReceiptTotal(draft)` | Total mismatch (section 3.6). |
| `buildReceiptExpense(draft, options)` | Full `expense.created` payload, open or counted, in any currency. |
| `receiptAssignView(inputs, memberIds)` | Live totals for each member, open lines, the open part, `counts`, `saveError`. Also net, tax, and total of each member, line, and tax group (section 3.11). |
| `scanTaxWarnings(draft)` | Tax checks of a scan draft, for both readers (section 3.11). |
| `inferTaxMode`, `inferTaxCodes`, `attachCoupon` | Reader helpers: prices with or before tax, a code that could not be read, a coupon line on its item (section 3.11). |
| `parseTaxRate`, `taxFromRate`, `normalizeTaxRate`, `normalizeTaxCode`, `allocateByPrice` | Rates as decimal text, tax from a rate, cleaning, the line share of a group tax. |
| `unassignedReceiptLines(inputs)` | Lines with no member. |
| `setItemMembers`, `splitUnassignedAmong` | Rows for a full member set, for "split the rest". |
| `itemsAssignedBodies(expense, rows)` | Event bodies, cut at 400 rows. The caller adds the envelope. |
| `applyItemAssignments(data, rows)` | The fold rule, for previews. |
| `diffItemAssignments`, `assignmentSessions` | Activity log lines. |

The scan draft input type `ReceiptScanInput` is plain data in core. It matches the API scan draft (`ScanDraft` in `packages/schema/src/scan.ts`). Items have `name`, `quantity`, `line_minor`, `tax_code`, and `coupon_minor`. The receipt has `currency`, `tax_minor`, `tip_minor`, `discount_minor`, and `total_minor`. Optional: `tax_groups`, `item_count`, `savings_minor`.

### 3.10 Receipt text parser (on-device scan, D33)

The default scan runs on the device. An OCR engine in the browser reads the photo and gives text lines. The layout reader in the receipt reader package (`readReceiptLayout`, then `layoutScanDraft`) turns the lines into the same draft as the server scan (`ScanDraft`, section 13 of [02 Architecture](02-architecture.md)). Scanned receipt is the same for both. Code: `packages/receipt-reader/src/text`. Tests: `packages/receipt-reader/test/text-*.test.ts`, fixtures in `tests/fixtures/receipts/ocr`.

```mermaid
flowchart TD
  P["Photo on the device"] --> O["OCR engine: lines with text, confidence, box"]
  O --> C["Read and cap: 1,000 lines, 256 characters each, control characters out"]
  C --> B{"Every line has a box?"}
  B -- "Yes" --> G["Group lines into visual rows by height overlap, left to right"]
  B -- "No" --> T["One row for each line, text order"]
  G --> A["Read each row: amount at the end, keyword, quantity, name"]
  T --> A
  A --> M["Walk the rows: items, wrapped names, extras, VAT table"]
  M --> S["Sum check like the server: warnings, never a failure"]
  S --> D["Draft, warnings, confidence summary, lines of each item"]
```

| Input | Type | Rule |
|---|---|---|
| `input` | `OcrPage` or `string` | `OcrPage { lines: OcrLine[] }`, `OcrLine { text, confidence?, bbox? }`. Plain text is split on line breaks (tests and a paste fallback). |
| `options.currency` | ISO 4217 code | The group currency or the one the member chose. It sets the decimal places. An unknown code throws `RECEIPT_CURRENCY_UNKNOWN`. |
| `options.locale` | `'en'` | Keyword table. One table file for each language (`locale-en.ts`). |

| Output | Rule |
|---|---|
| `draft` | Same fields and limits as `ScanDraft`: items (`name`, `quantity`, `unit_minor`, `line_minor`), `tax_minor`, `tax_included`, `service_minor`, `tip_minor`, `discount_minor`, `total_minor`. Checked by the `ScanDraft` schema. |
| `warnings` | Server codes where they fit, and five new codes (table below). `index` is the item, `line` the input line. |
| `confidence` | `mean` (0 to 100), `low_lines`, `check_items`, `check_lines`: the UI says "Hard to read". An item is checked when its name has fewer than 3 letters, a line of it is under `SCAN_TEXT_LOW_CONFIDENCE`, letters were read as digits, or the facts did not settle two readings of its amount. A row is as sure as its least sure segment of 3 characters or more. A blurred `1x` or tax code beside clear words does not count. |
| `item_lines` | The input lines of each item, for highlights. |

#### Rules

| # | Rule | Detail |
|---|---|---|
| R1 | Price at the end of a row | Up to 3 trailing flag words are skipped (`A`, `B`, `T`, `Z`, `*`, `-`, a currency). A currency symbol or code may stand before or after (`$`, `£`, `EUR`, `US$`). Decimal point or comma. The last mark followed by exactly as many digits as the currency has decimals is the decimal mark. Other marks must group 3 digits. A minus before, a trailing minus, or brackets make it negative. A stray space is joined (`12 .50`, `12, 50`). Without a decimal mark, a number is not a price (zero-decimal currencies excepted). |
| R1a | OCR letters in a number | Inside a number, `O` and `D` read as 0, `l`, `I`, `i`, `\|` as 1, `S` as 5, `B` as 8. There must be no more letters than real digits. A leading `S` before a digit is the dollar sign. A letter after a full number is a flag, not a digit (`12.50B`). Warning `amount_corrected`. |
| R2 | Rows and names | With boxes: lines that share at least half the lower height are one row. A name row joins the price row below it: up to 2 rows inside the item list or under a column header; before the first item, only when the boxes line up or the price row goes on in lower case. A modifier row (`+`, `-`, `with`, `no`, lower case, or indented) under an item adds to its name. A run of name rows then a run of the same number of price rows pairs one to one (split columns without boxes). |
| R3 | Quantities | `2 x Name`, `2x Name`, `2 Name`, `Name x2`, `Name 2 x 3.50`, `Name 2 @ 3.50`, `Name 3.50 x 2`, with or without the line total. A row with only `2 x 3.50` gives the quantity to the name rows above it, to the item above with the same total, or to the item below with that total. Quantity 1 to 99. The unit price is kept only when unit times quantity is the line. |
| R4 | Weights | `0.452 kg @ 2.99/kg` (also `lb`, `g`): quantity 1, no unit price. Without a printed total the line is weight times price, rounded half away from zero, in `bigint`. |
| R5 | Keyword rows | Case-insensitive whole words in the first 3 words of the label. OCR swaps fold (`T0TAL`, `SUBT0TAL`). Words of 6 letters or more may have one wrong letter. The first rule in the table order wins: info, noise, total with "incl", payment, subtotal, suggested tip, tip, service, tax, discount summary, discount, total. A keyword with no amount takes the amount of the next price row. |
| R5a | Total | The largest total, the last of equals. Payment and total rows close the item list. Tip, service, and discount rows under the chosen total are ignored. A tax row under it counts when no tax row is above it ("incl. VAT"). |
| R5b | Not items | Payment rows (cash, card, change, tendered), info rows (total items, total savings, points), noise rows (VAT number, phone). |
| R6 | Suggested tips | After a "suggested" or "tip guide" row, rows with a percent are skipped. A row with only a percent and an amount is never an item. |
| R7 | Header and footer | Name rows with an address, phone, date, time, card digits, web address, or a word such as table, server, thank: never joined to an item. Name rows before the first item or after the total make no warning. |
| R8 | VAT summary table | A header row (two of VAT, rate, net, gross, with net, gross, or rate) or a row with a percent and 3 amounts starts the table. Rows with 2 or more amounts are table rows, never items. Where net plus VAT is gross, the VAT is the smaller part. Its sum is the tax when there is no tax row, and the tax is then included. |
| R9 | Sum check | As the server: items plus service plus tip minus discount, plus tax unless included, against the total. Mismatch is a warning with `difference_minor`. Tax included: told by the sums, then by the label ("incl") or a VAT table, then by the subtotal. Negative item lines become discount (`item_negative_as_discount`). |
| R10 | Hostile text | Caps on characters, lines, line length, items. Control, format, and bidi characters are removed. Names are plain text. No regular expression that can backtrack: each row is read with loops over at most 256 characters, so the time is linear in the input. |

| New warning | Meaning |
|---|---|
| `low_confidence` | An input line that gave an amount has OCR confidence below 60. |
| `line_unparsed` | A row inside the item list could not be read as an item. |
| `amount_corrected` | An amount was read after R1a. |
| `subtotal_mismatch` | The printed subtotal differs from the item sum (with or without the discounts above it). |

| Limit (`packages/schema/src/limits.ts`) | Value |
|---|---|
| `SCAN_TEXT_MAX_CHARS` | 200,000 characters of plain text |
| `SCAN_TEXT_MAX_LINES` | 1,000 lines |
| `SCAN_TEXT_MAX_LINE_LENGTH` | 256 characters |
| `SCAN_TEXT_LOW_CONFIDENCE` | 60 |
| `SCAN_MAX_ITEMS` (shared with the server) | 200 items |

#### Worked example (USD)

| Line | Text | Rule | Result |
|---|---|---|---|
| 0 | `CORNER CAFE` | R7 | Header, waits as a name |
| 1 | `12 High Street` | R7 | Noise: line 0 is dropped as a header |
| 2 | `2 x Latte 7.00` | R1, R3 | Item Latte, quantity 2, line 700 |
| 3 | `Blueberry muffin 3.25` | R1 | Item, line 325 |
| 4 | `Orange juice` | R2 | Name row, waits |
| 5 | `2 @ 2.50 5.00` | R3 | Item Orange juice, quantity 2, unit 250, line 500 |
| 6 | `Member discount -1.00` | R5 | Discount 100 |
| 7 | `Subtotal 14.25` | R5 | Subtotal 1425 (items 1525 minus discount 100: no warning) |
| 8 | `Tax 8% 1.14` | R5 | Tax 114 |
| 9 | `TOTAL 15.39` | R5a | Total 1539, closes the item list |
| 10 | `VISA 15.39` | R5b | Payment, not an item |

Check: 1525 - 100 + 114 = 1539, so the tax is added on top: `tax_included` is false. Draft: 3 items, `discount_minor` 100, `tax_minor` 114, `tip_minor` 0, `total_minor` 1539, no warnings.

#### Known limits

| Limit | Effect |
|---|---|
| Thousands with a space (`1 234.50`) | Not read. The row has no amount and shows as unparsed or a name. |
| A price that lost a digit (`12.5` in a 2-decimal currency) | Not read as an amount. |
| A leading `S` before digits | Always read as `$`, also when OCR misread a 5. |
| First item name on two rows, no boxes, no column header | Only the price row is the name, unless it goes on in lower case. |
| Keyword words at the start of an item name ("Discount biscuits 1.00") | Read as a keyword row. |
| Names and prices in two runs of different length (no boxes) | Paired from the end of the names; the rest is unparsed. |
| Receipt currency | Never changed from the option. A different printed code gives `currency_differs`. |
| Languages | English only. |

#### Accuracy on the fixtures

| Fixture | Shows | Result |
|---|---|---|
| `us-restaurant` | Sales tax, tip, two totals, suggested tips, card slip | Exact |
| `uk-supermarket` | VAT flags, multibuy and loyalty savings, weight, quantity above, VAT table | Exact |
| `cafe-quantities` | Decimal comma, every quantity form, "incl. VAT" under the total | Exact |
| `discounts-coupons` | Line discounts, coupon with trailing minus, total savings | Exact |
| `wrapped-names` | Names on two rows, modifiers, service charge | Exact |
| `noisy-ocr` | OCR letters, stray space, `S` for `$`, low confidence | Exact, with 5 warnings to check |
| `split-columns` | Names and prices as separate OCR lines with boxes | Exact |
| `yen-ramen` | Zero-decimal currency | Exact |
| `non-receipt`, `empty` | No receipt | No items, `no_items` and `total_missing` |

Property tests render random receipts in 4 layouts: inline, quantity inline, quantity row below, and boxes in random order. They add OCR noise of the tolerated classes. The parser reads back the same items and total. Other property tests check that no text throws and that the time stays linear.

### 3.11 Tax codes and tax groups

Many receipts print a tax code after each price and a tax table at the end. Costco UK prints `A` (VAT 20%) or `Z` (0%) on each line. Its table gives the net and the VAT of each code. A US receipt marks taxable lines with `T` and prints one sales tax line. A member who took only zero-rated or non-taxable lines must pay no tax.

| Data | Where | Rule |
|---|---|---|
| `tax_code` | Each line of the item split, optional | 1 to 4 upper-case letters or digits. It must name a group (`ITEM_TAX_CODE_UNKNOWN`). |
| `coupon` | Each line, optional | Display only. The price is already after the coupon. |
| `tax_groups` | Item split inputs, optional, at most 8 (`MAX_RECEIPT_TAX_GROUPS`) | `{ code, rate?, amount }`. Each code once (`ITEM_TAX_GROUP_DUPLICATE`). |
| `amount` | Each group | Tax of the group in minor units, as printed. It is the truth. |
| `rate` | Each group, optional | Percent as decimal text: `20`, `8.875`. 0 to 100, at most 4 decimals. Display and checks only. |
| `tax` | Item split inputs | Still the whole tax. I14 is unchanged. Group amounts sum to at most `tax` (`ITEM_TAX_GROUPS_EXCEED_TAX`). |
| Untyped tax | Derived | `tax - sum(group amounts)`. |

| Rule | Value |
|---|---|
| Line tax | The amount of a group is shared over the lines with its code in proportion to their prices, with `allocate()`. Ties go to the earlier line. |
| Coupon line with a code | A negative line lowers the base of its group. The negative lines together get `-round(T x Q / N)` (half up; `Q` their size, `N` the group sum), shared by size. The positive lines get `T` plus that amount, by price. The parts sum to `T`. |
| Group with tax | Its lines must sum above 0 (`ITEM_TAX_GROUP_EMPTY`). |
| Line tax to members | The tax of a line follows its assignees by their weights, like its price (`allocate()` with the same weights). |
| Untyped tax | Spread over the item subtotals of the lines with no code. When those lines carry no value, over all subtotals. |
| Prices before tax | A member pays items, discount, line taxes, untyped tax, service, and tip. |
| Prices include tax (`tax_included`) | Nothing is added. The same parts are computed for display: the tax inside each line and each member. |
| Receipt discount | Not part of any tax base. Tax amounts come from the receipt, so the receipt discount is spread over `s(m)` as before. A coupon on a line lowers the line price and so its group base. |
| Old events | Without `tax_groups` and codes, every line is untyped, so the rule is exactly the rule before (property test against a frozen copy). An empty `tax_groups` is the same. |
| Open receipt (I21) | Unchanged, with one more case: a member whose share would fall below 0 (a coded coupon line with its negative tax) keeps the receipt open. |
| Shares | Sum to the amount, always (I04). |

#### Telling prices with tax from prices before tax

`inferTaxMode` decides. The sums go first, the receipt or the model only after.

| Step | Test | Result |
|---|---|---|
| 1 | Every group has a printed net, and the lines (after coupons) equal the sum of nets | Tax on top |
| 1 | Lines equal nets plus tax | Prices include tax |
| 2 | Lines minus discount plus service and tip, plus tax, equal the printed total | Tax on top |
| 2 | That base equals the printed total | Prices include tax |
| 3 | The receipt or the model said it | As said |
| Fix | Tax on top and the total read equals the base (the "total excl. VAT" line was read) | Total becomes base plus tax, warning `total_excludes_tax` |

#### Draft rules (`receiptDraftFromScan`)

| Rule | Value |
|---|---|
| Mode | A `tax_included` of true or false is kept, so the person's switch on Scanned receipt wins. Only a missing or null flag goes to `inferTaxMode`. The reader runs `inferTaxMode` on the model's output first. |
| Codes | Cleaned (`normalizeTaxCode`). A code that names no group is dropped: the line is untyped. |
| Coupons | With `negativeLines: 'coupons'`, a negative line goes on the line just before it when the codes match or one is missing and the coupons stay at most the list price. The item takes the coupon code when it has none. Others go to the receipt discount. A scan draft already carries `coupon_minor`. |
| Missing code | `inferTaxCodes`: when one group falls short and the lines with no code fill the gap exactly, they get its code. Else one such line gets the code of the one group whose gap equals its amount. |
| Group amount | The printed tax, else `taxFromRate` of the group lines (half away from zero). |
| Tax | The sum of the groups when every line has a code or the sum is larger than the printed tax. Else the printed tax: the rest is untyped. |
| Empty group | A group whose lines do not sum above 0 is dropped. Its tax becomes untyped. |

#### Scan warnings (`scanTaxWarnings`)

| Code | When |
|---|---|
| `tax_code_unknown` | An item code that no group names (only when there are groups) |
| `tax_groups_mismatch` | The group taxes do not sum to `tax_minor`. Has `difference_minor`. |
| `tax_rate_mismatch` | Rate times net differs from the printed tax by more than rounding: half a minor unit for each line of the group, at least 1 |
| `tax_group_net_mismatch` | The lines of a code do not sum to the printed net (plus the tax when included) |
| `tax_group_empty` | A group with tax and no line value |
| `tax_code_inferred` | A missing code was told from the table (reader warning) |
| `total_excludes_tax` | The total read was before tax (reader warning) |
| `item_count_mismatch` | Quantities do not sum to the printed item count |
| `savings_mismatch` | Coupons plus discount differ from the printed savings. Has `difference_minor`. |

#### Worked example: Costco UK (GBP, prices before VAT)

The receipt has 56 printed lines: 45 items and 11 coupons. The VAT code of the eggs line was cut off at the paper edge. The table: `A 20.00%` net 163.74, VAT 32.74; `Z 0.00%` net 258.27, VAT 0.00. Total excl. VAT 422.01. Total incl. VAT 454.75. Test: `packages/core/test/receipt/tax.test.ts`.

| Step | Result |
|---|---|
| Mode | Lines after coupons 42201 = nets 16374 + 25827, so VAT goes on top |
| Coupons | 11 coupons go on their items: `PITD MEDJOOL DATE` 899, coupon 450, price 449, code Z |
| Eggs | Group Z falls 999 short; the eggs line is 999, so it gets Z |
| Groups | A amount 3274, Z amount 0. Tax 3274. Total 45475 matches |

VAT of the A lines (3274 over the 14 A lines, sum 16374):

| Line | Price after coupon | Exact share | VAT |
|---|---|---|---|
| KS TRIP SATIN 10X4 | 1649 | 329.72 | 329 |
| PURINA ONE 7.5KG | 2499 | 499.68 | 499 |
| COMFORT PURE 160W | 479 | 95.78 | 96 |
| RUBICON SPRK GUAVA | 999 | 199.75 | 200 |
| OLD JAMAICA 24X330 (coupon 200) | 599 | 119.77 | 120 |
| OLD JAMAICA 24X330 (coupon 200) | 599 | 119.77 | 120 |
| KS JUICE 40/200ML | 1299 | 259.74 | 260 |
| KS ROLL TOWEL 12PK | 1789 | 357.71 | 357 |
| KS LIQ NONBIO 178W | 899 | 179.76 | 180 |
| FUR BODY PILLOW (coupon 900) | 999 | 199.75 | 200 |
| SKIN1004 CENTELLA (coupon 500) | 1499 | 299.73 | 300 |
| PORK KNUCKLE | 667 | 133.37 | 133 |
| KS MIXED NUTS&MACS | 1399 | 279.73 | 280 |
| ORAL B 3D 6 X 75ML | 999 | 199.75 | 200 |
| Sum | 16374 | 3274 | 3274 |

The floors sum to 3264 and leave 10 units. They go to the 10 largest remainders. Only Trip Satin (0.72), Roll Towel (0.71), Purina (0.68), and Pork Knuckle (0.37) get no extra unit.

Members: Ana takes the A lines but Oral B and the towels. Ben takes only meat (all Z). Cy takes the other Z lines and Oral B. Ana and Cy share the towels (weights 1 and 1).

| Member | Net | VAT | Share |
|---|---|---|---|
| Ana | 14481 | 2896 | 17377 |
| Ben | 11699 | 0 | 11699 |
| Cy | 16021 | 378 | 16399 |
| Sum | 42201 | 3274 | 45475 |

Towels: price 1789 gives Ana 895 and Cy 894. VAT 357 gives Ana 179 and Cy 178 (lower member ID first). Ben pays no VAT.

#### Worked example: US sales tax (USD, 8.875% on taxable lines)

| Line | Code | Price | Tax | Member |
|---|---|---|---|---|
| Paper towels | T | 1299 | 115 | Ana |
| Milk | none | 349 | 0 | Ana |
| Bread | none | 299 | 0 | Ben |
| Apples | none | 450 | 0 | Ben |
| Detergent | T | 899 | 80 | Cy |

Group T: rate 8.875, no printed amount, so `taxFromRate(2198, '8.875')` = 195.07, rounded 195. Shared by price: 115.24 and 79.76 give 115 and 79, and the last unit goes to the larger remainder (Detergent). Shares: Ana 1763, Ben 749, Cy 979, sum 3491 = 3296 + 195.

#### What a reader must produce (`ScanDraft`)

| Field | Content |
|---|---|
| `items[].line_minor` | The printed list price, never negative |
| `items[].coupon_minor` | Coupons printed right under the item, positive. The amount to split is `line_minor - coupon_minor`. |
| `items[].tax_code` | The printed code, cleaned. Absent when unreadable. |
| `tax_groups[]` | One row of the tax table for each code: `code`, `rate` (percent text), `net_minor`, `tax_minor`. Each value optional, but a row has a rate or a tax. A US receipt with one tax line and flagged lines gives one row with that code. |
| `tax_included` | From `inferTaxMode`. Absent when it cannot be told. |
| `total_minor` | The amount paid, with tax |
| `item_count`, `savings_minor` | As printed, for the checks |
| Warnings | The reader's own, then `scanTaxWarnings(draft)` |

### 3.12 Receipt line positions and the kept crop

Each scanned line keeps where it was read, for the peek and the viewer ([02 Architecture](02-architecture.md) section 13.5). A position is display data. It never takes part in money.

| Step | Rule |
|---|---|
| Place of a line | The union of the OCR boxes of its rows, normalised to the processed picture (0 to 1). A two row item covers both rows. A coupon row has its own box. |
| Overlap of two photos | A line read on both keeps the place farther from the edge of its photo, where the print is sharper and the line is whole. |
| Placement of photos | The first photo starts at 0. Each next photo is shifted by the median height difference of the lines matched across the seam, in picture widths. With no matched line it goes right under the last one. |
| End of the totals | Of the photos that read the totals, the highest end in the joined view. A card slip read below it never moves it down. |
| Server lines | They take the place of the device line the compare aligns them with ([02 Architecture](02-architecture.md) section 13.4), or none. |

The kept crop runs over the joined strips:

| Step | Rule |
|---|---|
| Top | The top of the first item, less a margin of 0.012 picture widths (`RECEIPT_CROP_MARGIN`) |
| Bottom | The lower of the end of the totals and the bottom of the last item, plus the same margin |
| No totals | No crop: the whole receipt is kept |
| Each strip | The part of the crop that falls on it. A strip with less than 1% of its height in the crop is left out. |
| Joining strips | All strips are joined into one picture, in their places of the joined view, while the picture keeps 600 px of width inside the picture limits: at most 20 widths tall (taller when its strips are narrower than 600 px). Only a longer receipt makes more pictures; pictures past 5 are left out. |
| Stored positions | Each box is moved and scaled to the cut strip, then to its place on the kept picture, then stored in whole ten-thousandths. The `top` of each picture is its new start in the joined view. A line on a strip that is not kept has no position. |

---

### 3.13 PDF receipts, screenshots and digital layouts

Some shops send the receipt as a PDF or show it in their app. The scan reads these too ([02 Architecture](02-architecture.md) section 13.6). Code: `packages/receipt-reader/src/text/pdf-text.ts`, `pdf-plan.ts`, `digital.ts` and `stack.ts`, and `apps/web/src/features/scan/pdf/`. Tests: `text-digital.test.ts` (core) and `scan-pdf.test.ts` (web).

**From the text layer to rows** (`ocrPageFromTextItems`). The PDF library gives positioned text items. Each has a string, a matrix and a width.

| Step | Rule |
|---|---|
| Place | The item's matrix times the view matrix of the rendering gives its baseline, its direction and its size in pixels. |
| Direction | The main direction is the one with the most characters. Items more than 20 degrees off it are left out (a stamp, a margin note). A page whose text runs sideways or upside down is turned by quarter turns first (`textRotation`). |
| Lines | Items whose baselines are within 0.4 of the smaller font size are one line. Their runs are sorted left to right, whatever their order in the file. So right to left text reads in its visual order, as on paper. |
| Spaces | The letter gap is the median gap between single glyphs, when there are 3 or more. Else it is 0.12 of the size. A gap wider than the letter gap plus 0.12 of the size is a space. So a word split into glyphs joins again. |
| Columns | A gap of 1.6 font sizes or more starts a new cell. Each cell is one OCR line with its box. The layout reader rebuilds rows from the boxes, as for a photo. |
| Text | Ligatures (fi, fl, ffi and the like) become their letters. Soft hyphens, zero width characters and byte order marks are dropped. No-break spaces and tabs become spaces. |
| Confidence | 100. The engine is `pdf-text`. |

**How each page is read** (`pdfPageKind`).

| Page | Rule |
|---|---|
| Text | At least 20 characters and 0.5 characters per square inch. Read from its text layer. |
| Picture | Less text, and pictures that cover at least a quarter of the page. Rendered and read by the device reader, like a photo. A scan is already flat, so no paper edges are looked for. Grain on a full page scan could pass for an edge. The light is evened out and the contrast stretched. |
| Empty | Neither. Skipped. A PDF with no page to read is "nothing readable". |
| Slid picture | Every page has little text and draws the same tall picture (same pixels, same size, at least 1.5 page heights), each at another height (`paginatedImage`). The picture is read once, whole, as a long screenshot. |

**Digital pictures** (`looksDigital`). A screenshot or a PDF picture has no paper to find. It is told by its pixels, on a grid of at most 60,000 samples. At least 45 percent are white (253 to 255 in each channel) or transparent. At most 3 percent are nearly white (235 to 252). A camera photo fails: noise and shade spread its white paper over many values. A dark mode screen fails too, and keeps the photo path. Only a PNG is judged on its own pixels. A JPEG or WebP goes the photo path. A digital picture is made grey, transparent pixels on white, and scaled to 1480 pixels wide (`DIGITAL_READ_WIDTH`). Small print is made larger. There is no straightening, no pen removal and no row levelling.

**Tall pictures and tall pages.** Some digital pictures are more than 2.2 widths tall. They are cut into strips of at most 1 width (`tallPictureStrips`). Each cut is in the middle of the blank band nearest the strip's end. So no printed row is cut (`blankStrips`, `gapStrips`). A row is blank when its grey values spread by 10 or less. A row is also blank when each pixel is within 10 of the value its column has in most rows. So a frame line down the side of an app's receipt does not make every row look printed. A strip is cut at the limit only when its lower half has no blank row. A tall PDF page is rendered in strips cut between its line boxes (`boxStrips`). Each strip is at most 2 widths tall and 4.2 million pixels.

**Joining.** Pages and strips never show the same line twice, so there is no overlap search. Their lines are joined into one page (`joinPieces` in the app). Each part is scaled to the width of the first and put below the one before. The receipt is read once from that page. So a tax table or a discount that a break cuts keeps its context. Two equal lines one after the other stay two lines. Each place found is given back to the part it is on, for the viewer and the peek. `stackReceiptPages` in core joins layout pages the same way. It also repairs one row cut by a break. A line may sit in the bottom 4 percent of one page and the top 4 percent of the next. If the two read alike, it is kept once. Pages read from their own text are never repaired.

**Rules for digital layouts.** These rules are in the layout reader. Every till paper fixture still passes.

| Rule | What it does |
|---|---|
| D1 | A total closes the item list only when items were read before it. A delivery order prints its total at the top, so the list starts after it. |
| D2 | Fees map to service: delivery fee, delivery charge, marketplace fee, booking fee, small order fee, platform fee, packaging fee. They are shared like a service charge. |
| D3 | Rows named promotion, promotions or price cut are discounts. A negative one right under an item is that item's discount. Anywhere else it is a receipt level discount. A currency sign on an amount (`£1.20`) is part of the amount. |
| D4 | Table columns: description, quantity, unit price, a VAT rate or code, total. A count and a unit price before the line amount are read as such only when the count times the unit price is the line. That reading wins over a size in the name (`4x40`). A rate column right before the amount is no count. |
| D5 | A receipt with no items but a printed total (a ride, a ticket) gives one item named from the total's label, at the total. |
| D6 | "Total discount" and "Total discounts" are savings, like "Total savings". The savings are checked against the discounts. |
| D7 | A weight row (`0.438 kg @ £15.99/kg`) with no amount at its end is not an item. |
| D8 | A tax table with spaced rates (`A 0 % 13.91 0.00`) is read. A line whose code letter is in that table counts as a coded row. When the table's sales add up to the total, tax is included. A total before tax equal to the total, with tax, is dropped. |
| D9 | A number of up to 3 digits that ends a name right before the amount is part of the name (`Tomatoes 400`). A longer one is a product code and is dropped. A discount row's percent is never a count. |
| D10 | The reader can set a gap inside a number of a screenshot (`1.5 8`). A one decimal number followed by one digit is joined (`1.58`). In a row with no other amount, this is done only at the end of the row. In a row with other amounts the gap may part two columns, so the join needs a check from the row. The joined amount equals another amount of the row (`1x 3.49 3.4 9 Z`, `8.00 -8.0 0 Z`), or it is zero at the end of the row (`VAT 0% 25.80 0.0 0`). A rebate row keeps its minus sign this way. |
| D11 | The reader can also set a gap after the first digits of a total (`TOTAL 45 4.75`). A total or payment row keeps the short number joined in front (454.75) only when the printed parts confirm it: the total before tax plus the tax, or the gross of every tax group. A rate read with the letter O (`O%`) is a rate of 0. |
| D12 | An invoice table: description, quantity, price before VAT, VAT, price (`Home Broadband 1 £20.83 £4.17 £25.00`). Two or more prices before the line amount are columns, never part of the name; a bare count before them is the quantity. A column is the unit price only when the count times it gives the line. |

A total printed twice (at the top and on the payment line) counts once. Numbers that are not money (distances, times, dates) have no currency form and are not amounts.

**Rules for bills.** A supplier's bill (broadband, phone, energy) read as a PDF has its own shapes. These rules are in the layout reader too.

| Rule | What it does |
|---|---|
| B1 | Account balances are not payments. "Balance brought forward", "previous balance" and "opening balance" give the balance before the bill. "Balance", "new balance", "closing balance" and "carried forward" give the balance after it. A balance with "credit" or "CR" on its row is a credit. Suppliers print the opening balance's sign their own way, so only the sums tell a credit from a debt. When the opening balance less the bill's total is the credit left after it, the credit paid the bill. The credit used becomes a discount of the whole bill, and the total is what was left to pay. A £25.00 bill on an account £49.88 in credit, leaving £24.88 of credit, is £0.00 to pay. A debt brought forward leaves the total as printed. |
| B2 | A row with a price before and after its discounts (`£49.00 £25.00`, the first struck through), with discount rows under it that add up to the gap, is the price before them. The discount rows are that line's discounts. Neither amount is a second reading to choose from. |
| B3 | "Detail" and "details" are column header words (`Detail Amount`). Rows right above a column header are headings of the table (`Talk`) and are never names. A note under a line ("Offer end date: 29th August 2027", "valid until", "credit goes towards") is neither an item nor part of a name. |

### 3.14 Joining the photos of a long receipt

A long receipt is read from several photos. `mergeReceiptPages` in the receipt reader joins their lines into one list. Code: `packages/receipt-reader/src/text/merge.ts` and `align.ts`. Tests: `merge.test.ts` and `merge-simulation.test.ts`.

Photos can overlap by any amount, from nothing to nearly all. They can come in any order. One can be taken twice, after a step back, or two places back. The merge does not trust the order or the overlap. It aligns lines.

The merge keeps one list of lines, the consensus. Each line holds the readings the photos gave of it. It starts with the photo with the most lines. Each next photo is the one that lines up best with the list so far. It is placed by a sequence alignment with gaps:

| Step | Rule |
|---|---|
| Match | Two lines match when they are alike: the same item number, the same amount, a like name. The score of a match is how alike they are. |
| Gap | A line that one side has inside the shared part costs 1.5. Such a line is kept, and marked doubtful. |
| Ends | The photo may land above the list, below it, across one end, or wholly inside it. Its lines past the end of the list are new lines, at a tiny cost. Up to 5 lines at an edge inside the list are copies cut at the edge of a photo, at 0.5 each. |
| Seams | Where two parts were joined with no photo across them, new lines may come in, like at the ends. |
| Enough | A placement needs 2 matched lines and a score of 6. |
| Weak | With 3 matched lines or fewer, two more choices are tried: the photo set apart in capture order, and a one line overlap. The receipt facts choose between them. |
| Nothing new | A photo that adds no line is noted ("shows no line that the other photos do not show"). Its readings still vote. It does not count as a second view that confirms a doubtful line. |

A beam of up to 16 candidate lists goes through the photos. Each candidate keeps up to 2 placements of each photo within 4 points of the best. At the end every candidate is checked against the printed facts. These are the item count, the tax group sums, the total, and the savings. The candidate with the most facts that agree wins. On a tie, the best score wins, then the most lines.

Lines read on two photos vote for their text and amount. A doubtful line is kept or dropped by the facts. When the facts cannot decide, it is kept and flagged for the member to check. One fact still holds then: the lines cannot add up to more than the printed total. When they do, doubtful lines go, the last first, until the sum is at or under the total. This happens only when no fact that agreed stops agreeing (the item count, say). If dropping them all still leaves the sum too high, the cause is elsewhere and none goes. A short receipt taken twice gives such a copy, because one line is too little to place a photo.

Some lines only look like items. They are a price with no name, or the total or payment read again next to other items (`Amount 17.88` of a card slip). The facts decide them after the copies and second readings, so a price with no name never stands in for a misread amount. Such a line stays unless the facts agree only without it ("not an item").

Equal lines are not always copies. The same item is often bought twice in a row, or again further down. Rules:

- Two equal lines inside one photo are two lines. A photo never matches itself.
- At a seam no photo spans, a second copy of a repeated run is doubtful. The facts decide.
- A line read only at the edges of two photos may be one line or two. A second copy is tried. It is kept only when the facts need it ("listed twice. Check it").

A simulation tests this with no phone. The synthetic warehouse receipt is cut into windows with any overlap from 0 to 95 percent. Windows come out of order, repeated, after a step back, or two places back. Names, digits, and item numbers are misread. Rows are lost or cut at the edges. Items are bought twice in a row or again far below. On a fixed set of 300 captures, 238 show every line. The earlier merge only joined the bottom of one photo to the top of the next. It gave the right list for 79 of them (33 percent). The alignment gives it for 232 (97.5 percent). The rest are two photos swapped that share no line, and a misread sign. And a copy placed next to the wrong one of two equal lines, where the totals agree either way.

Scanned receipt then checks for duplicates (`findRepeatedRuns` in `receipt/repeats.ts`). A run of 2 or more lines that repeats an earlier run line for line is flagged "Read twice?". Two lines are the same when the amounts are equal. The item numbers must be equal too, or the names at least 80 percent alike. One repeated line is never flagged. The item sheet shows the item count and total now, without the copy, and on the receipt. It removes the copy only on a tap.

### 3.15 The receipt camera: trigger and sweep

The camera of [02 Architecture](02-architecture.md) section 13.3 asks the receipt reader when to take a photo. Code: `packages/receipt-reader/src/capture/`. Every number is in `config.ts` with a note on how it was chosen.

The trigger of photo mode (`trigger.ts`):

| Rule | Value |
|---|---|
| Sharp | At least 0.7 times the sharp end (the 80th percentile) of the session's looks of the last 3 seconds. Never under 0.02. |
| Steady | At most 1.5 times the calm half (the median) of the recent motion, or the old fixed bar of 3.5, whichever is more. Never more than 4 times that bar before the last step, so a fast scroll does not become the calm. |
| Hold | 60 percent of the looks of the last half second are good, and at least 2 looks. One bad look does not start the hold again. |
| Relax | After 1.5 seconds on paper with no photo, the bar comes down a step every half second: sharp 0.15 lower, steady 0.75 wider. From the second step a framing issue no longer holds it back. At the third step, 3 seconds in, the photo is taken. |
| Best frame | The sharpest look of the last 1.5 seconds is held at full size. A photo uses it when the look now is under 0.85 of it. |
| Next photo | When about a third of the last photo is still in view, the move counts as one relaxation step, and steadiness is not needed. At least 0.7 seconds between photos. |
| Lost | No photo while the place is lost. After 2.5 seconds lost on paper, one photo, placed by reading. |

The sweep (`sweep.ts`):

| Rule | Value |
|---|---|
| Travel | The row profile of each look is matched with the look before. The shifts add up to the travel, in picture heights. A look that does not match adds nothing and is unsure. |
| Keep | The sharpest frame of each fifth of a picture height of travel. Unsure frames: the sharpest of each 0.6 seconds. The first frame and the newest stay, so both ends are shown. At most 30 frames: the one whose loss leaves the smallest gap goes. |
| Choose | From the top, the farthest frame within 0.65 picture heights that is at least 0.8 as sharp as the sharpest in reach. That keeps about 35 percent overlap. Steps under 0.15 add too little and are skipped. The last frame shows the bottom. A gap wider than a picture takes the nearest frame past it. Every unsure frame is kept. At most the photo limit, in the order they were taken. |
| Pace | Faster than 0.45 picture heights a second, or more than 60 percent of the last second's looks under 0.7 of the sweep's sharp end: "A little slower". |
| End | A second with no paper, or 3 seconds still after a picture height of travel. Or Done. |
| Slow phone | Under 4 looks a second after 1.5 seconds: photos instead. |

Tests: `capture-trigger.test.ts` runs made up looks. They show a hand that is never still, a dim room, a slow steady scroll, and a fast scroll that stops. In each a photo comes within 3 seconds. `capture-sweep.test.ts` checks the choice on tables and on 300 random sweeps that go back and forth. Every row is covered, and neighbours share at least 35 percent. The count stays under the cap. The chosen frames are sharper than the frames on offer.

### 3.16 Service charge: in proportion, equally, or one person

A receipt has its fees as a list of named fees (`fees`), such as a delivery fee and a service charge, each with its own amount and split rule. Each fee is shared on its own, in list order, and a member's fee part is the sum of their parts. A receipt from before named fees has one unnamed service amount (`service`, with `service_split`), which reads as one fee and folds exactly as before (`receiptFees`). The scan readers put a fee in the single service amount (rule D2 of the PDF reader). The tip and the receipt discount are separate amounts, each with its own optional rule by the same three modes (`tip_split`, `discount_split`, absent = in proportion; 2026-12-18, owner). Each receipt can say how the service is split (`service_split`, I26). Tax always stays in proportion. A whole discount given to one member can take their total below 0, which the save rules refuse. Code: `serviceParts`, `receiptFees` and `chargeSplitOf` in `packages/core/src/split/item.ts`. Tests: `packages/core/test/split/service-split.test.ts`, `packages/core/test/split/charge-split.test.ts`, `packages/core/test/split/fees.test.ts` and `packages/core/test/projection/service-split.test.ts`.

| Rule | Who pays the service |
|---|---|
| `proportional` (default) | `allocate(service, members, s(m))`, as before the rule existed. |
| `equal` | `allocate(service, members, w)` with `w(m) = 1` for each member with a weight above 0 on a line that has a member, else 0. |
| `member` | The named member pays all of it. The other members pay none. |

| Case | Rule |
|---|---|
| Field absent | `proportional`. Every stored event folds to the same shares as before. |
| Service is 0 | Every rule gives 0 to everyone. `member` adds no share line. The app does not write the field. |
| Remainder | `equal` leaves at most one unit per member. The units go to the lowest member IDs (G5), as in every `allocate()` call. |
| Shared item | A member on a shared item counts once for `equal`, whatever the weight. A weight of 0 does not count. |
| `member` with no item | The member still pays the whole service and gets a share line with it. It is the member's own choice to cover the fee. |
| `member` not in the group | Refused, like an assignee from outside (`UNKNOWN_MEMBER` in the split, `UNKNOWN_REFERENCE` in the fold, I06). |
| Open receipt, `equal` | The preview spreads the service over the members who have items now. The open part carries none of it. The receipt counts 0 until every line has a member (I21). |
| Nobody has an item yet | `equal`: the whole service stays in the open part, like the `proportional` rule with no item value. `member`: the named member carries it in the preview. |

Worked example (GBP). Ana had items for 30.00 and Ben for 10.00. The service charge is 4.00.

| Rule | Ana service | Ben service | Ana share | Ben share |
|---|---|---|---|---|
| `proportional` | 3.00 | 1.00 | 33.00 | 11.00 |
| `equal` | 2.00 | 2.00 | 32.00 | 12.00 |
| `member` Ben | 0.00 | 4.00 | 30.00 | 14.00 |
| `member` Chloe (no item) | 0.00 | 0.00 | 30.00 | 10.00, and Chloe 4.00 |

With a service of 4.01 and `equal`, Ana gets 2.01 when her member ID is the lower one.

## 4. Currency conversion

### 4.1 Stored fields for each expense (D11)

| Field | Example | Note |
|---|---|---|
| `amount`, `currency` | 10000, EUR | Original |
| `rate` | `"0.8571"` | Decimal string. Base units for 1 original unit. |
| `rateDate` | 2027-03-14 | Published date of the rate used: the expense date (group time zone), or the latest earlier published day (D12). Stored as the optional `rate_date`. None for a manual rate. A recurring run stores it too (section 8.4). |
| `rateSource` | `provider`, `manual`, `provisional` | `provisional` means a cached rate from an offline device (D13). |
| `baseAmount` | 8571 | Minor units of the base currency |
| Shares and payer lines | Original and base | Both are stored |

### 4.2 Rate representation

| Rule | Value |
|---|---|
| Format | Decimal string. Parse to a rational `m / 10^k` with `bigint`. |
| Precision | At most 10 significant digits after any computation. |
| Rate rounding | Round half to even to 10 significant digits. |
| Same currency | Rate is exactly `"1"`. |
| Missing day | No published rate on the expense date (weekend, holiday): use the latest earlier published rate. |
| Manual rate | Any positive decimal, max 10 significant digits. It always wins. |

### 4.3 Conversion pipeline

```mermaid
flowchart TD
  A["Original shares and payer lines, allocated in original currency"] --> B["baseAmount = roundHalfAwayFromZero(amount x rate x 10^(eBase - eOrig))"]
  B --> C["Base shares = allocate(baseAmount, participants, original shares)"]
  B --> D["Base payer lines = allocate(baseAmount, payers, original payer lines)"]
  C --> E["sum(base shares) == baseAmount"]
  D --> F["sum(base payer lines) == baseAmount"]
```

| Rule | Value |
|---|---|
| Convert once | Convert the total only. Never convert each share alone. |
| Money rounding | Round half away from zero. Example: 2532.5 gives 2533. -2532.5 gives -2533. |
| Base shares | `allocate()` with the original shares as weights. |
| Exponent | Multiply by `10^(eBase - eOrig)`. Use the exact rational. |

### 4.4 Worked example: EUR expense in a GBP group

EUR 100.00 split equally A, B, C. Rate EUR to GBP = 0.8571.

| Step | Value |
|---|---|
| Original shares | 3334, 3333, 3333 (EUR cents) |
| Base amount | 10000 x 0.8571 = 8571.0, so 8571 pence |
| Remainders for weights 3334, 3333, 3333 | 5714, 7143, 7143 (out of 10000) |
| Floors | 2857, 2856, 2856 (sum 8569, L = 2) |
| **Base shares** | **2857, 2857, 2857** (sum 8571) |
| Wrong method: convert each share | 2858, 2857, 2857 (sum 8572, 1 penny too much) |

### 4.5 Provisional rate replacement (D13)

```mermaid
flowchart TD
  A["Offline expense"] --> B["Use last cached rate. rateSource = provisional"]
  B --> C["Sync: the app gets the server rate for the expense date"]
  C --> D{"rateSource == manual?"}
  D -- "Yes" --> E["Keep the manual rate. No change."]
  D -- "No" --> F{"New rate == stored rate?"}
  F -- "Yes" --> G["Event: rateSource = provider"]
  F -- "No" --> H["Event: new rate, new baseAmount, new base shares. rateSource = provider"]
```

| Rule | Value |
|---|---|
| Who confirms | The app on each device, after a pull or a rate refresh (F04-A5). It reads rates from the server (`GET /v1/rates`), never from the provider. The worker can call the same pure planner, `planRateConfirmations`. |
| Final rate | The rate of date D is final when the rate table has a published day on or after D with both currencies. Before that (offline, or today before publication) a lock from an earlier day is only provisional. |
| Provisional rate | The rate of the latest cached day on or before the expense date. If the cache has only later days, the earliest of them. With no cached rate, the form asks for a manual rate. |
| New rate | Event with the new rate, `rate_date`, base amount, and base lines (section 4.3). Original amounts never change. |
| Equal rate | Same value (`ratesEqual`): the event keeps the stored rate text, so the base values stay. Only `rateSource` becomes `provider`. |
| Manual rate | Never replaced. |
| Deleted entry | Not confirmed while deleted. After a restore, the next sync confirms it. |
| Event ID | A new UUIDv7 for each event (D06). An ID derived from the expense does not work: the server compares the whole event (I03), and two devices have other device and author fields. |
| Two devices | Both can send a confirmation. The first by seq applies. The second finds `rateSource = provider` and changes nothing. No conflict (data model section 4). |
| Stale confirmation | A confirmation applies only when its `base_version` is the current version of the entry. A confirmation planned before another change (a new date, an edit on another device) changes nothing and raises no conflict. The next plan on the newer state confirms the entry again. |
| Rate date window | A confirmation that applies must have a `rate_date` from the entry date back to `MAX_RATE_LOOKBACK_DAYS` (7) days before it, as `lockRate` gives (D12). Otherwise core rejects it (`RATE_DATE_IN_WINDOW`). A confirmation without `rate_date` (before rate dates existed) skips this check. |
| No member | A device with no chosen member sends no confirmation. Another device does. |
| Notice | When a confirmation changes a base amount, the app tells the member that balances changed (05 User flows section 5). |
| Settlements | Same rules with `settlement.rate_confirmed` (section 5.1). |
| Server check | See section 4.7. A confirmation with a rate that the server table does not give is refused. |

Example: the offline client used cached rate 0.8600. Sync gets 0.8571.

| | Rate | Base amount | Base shares (A, B, C) |
|---|---|---|---|
| Provisional | 0.8600 | 8600 | 2867, 2867, 2866 |
| Final | 0.8571 | 8571 | 2857, 2857, 2857 |

### 4.6 Inversion and cross rates (pivot)

The default provider publishes rates for 1 EUR (D12). EUR is the pivot.

| Need | Formula |
|---|---|
| EUR to Y | `r(Y)` as published |
| Y to EUR (inversion) | `1 / r(Y)` |
| X to Y (cross) | `r(Y) / r(X)` |
| Rounding | Compute the exact rational. Round once to 10 significant digits, half to even. |

| Example | Inputs | Exact value | Stored rate |
|---|---|---|---|
| GBP to EUR | r(GBP) = 0.8571 | 1 / 0.8571 = 1.16672500291... | `1.166725003` |
| JPY to GBP | r(JPY) = 162.45, r(GBP) = 0.8571 | 0.8571 / 162.45 = 0.00527608494921... | `0.005276084949` |

Conversion with the cross rate: JPY 4800 (exponent 0) to GBP (exponent 2).
4800 x 0.005276084949 x 100 = 2532.52. Rounded: 2533 pence (GBP 25.33).

---

### 4.7 Server check of provider rates (M3 security review, S3)

A member could send a confirmation with a made-up rate and get the label `provider`. The append path now checks every new claim of a provider rate. It uses the server table `fx_rates` and the same rule as a device.

```mermaid
flowchart TD
  A["Pushed event, client caller"] --> B{"providerRateClaim on the state before it"}
  B -- "no claim" --> OK["Go on: core checks"]
  B -- "claim: date, currency pair, rate, rate date" --> Q{"Both currencies ever in fx_rates?"}
  Q -- "no" --> U
  Q -- "yes" --> C["Read fx_rates: date - 7 days to the first later day with both currencies, at most date + 14"]
  C --> D{"lockRate locked and rateIsFinal?"}
  D -- "no" --> U["422, result invalid, RATE_UNAVAILABLE"]
  D -- "yes" --> E{"ratesEqual(rate, lock) and rate date equal when given?"}
  E -- "no" --> M["422, result invalid, RATE_MISMATCH"]
  E -- "yes" --> OK
```

| Event | Is a claim when | Date used |
|---|---|---|
| `expense.rate_confirmed`, `settlement.rate_confirmed` | It applies: the record is `provisional` and `base_version` is its version. A stale one changes nothing, so it is not checked. | Date of the record |
| `expense.created`, `settlement.created` | `rate_source: provider` and the currency is not the base currency | Date in the payload |
| `expense.updated`, `settlement.updated` | Same, unless the currency, the date, `rate`, `rate_source`, and `rate_date` all equal the record (an edit of the title keeps an old rate) | Date in the payload |
| Any event with `provisional` or `manual`, or in the base currency | Never | |

| Rule | Value |
|---|---|
| Comparison | Exact decimals with `ratesEqual` (`parseRate`), so `0.86` equals `0.8600`. A text that is not a rate is a mismatch. |
| Rate date | When the event names one, it must be the day of the lock. No rate date (events from before rate dates existed) checks the rate only. |
| Look-back | `lockRate` with `FX_LOOKBACK_DAYS` (7), the device default. |
| Final | The table must have a day on or after the date with both currencies (`rateIsFinal`), as the device planner needs. The server looks for it up to `RATE_FINAL_SEARCH_DAYS` (14) days after the date, so both reads are bounded date ranges. |
| Unknown currency | A currency that `fx_rates` never held gets `RATE_UNAVAILABLE` with no window read. The API keeps the list of held currencies for `RATE_QUOTES_REFRESH_SECONDS` (600). |
| Cost of one push | At most `sync.maxRateLookupsPerPush` (default 50) window reads. One more gives 413 `batch_too_large`, and the client sends fewer events at a time. Once a push has failed, no more claims are read: later events are checked by core only and end as `aborted`. |
| Who is checked | Client pushes and group creates. Worker posts (`SERVER_CALLER`) are not checked: the worker locks from the same table. |
| Batch | A batch holds create events only (data model section 4), so a confirmation never hides in a batch. A provider claim in a batch is checked when it is pushed. |
| Where | Core: `providerRateClaim` and `checkProviderRate` (pure, also usable by a device). API: `sync/rate-check.ts` reads the table, one window for each date and pair in a push. The decision runs inside the append transaction, because it needs the record (date, version, source) under the group row lock. The table read takes no lock. |
| Rejected push | Atomic, like `ATTACHMENT_MISSING`: the other events are `aborted`. |

| Case | Result |
|---|---|
| Device confirmed from `GET /v1/rates` of this server | Passes. The server table holds every day it served. |
| JSON restore on the same server | Passes while the server table still has the days of the old provider rates. |
| JSON restore on another server, or of days before its rate history | `RATE_UNAVAILABLE`. The restore stops. The operator can load more history (worker `backfillDays`). The restore cannot change a rate source. |
| Splitwise import | Not checked: base currency rows are rate 1, other rows are `manual` (section 10.5). |
| A day that the worker filled in later | A confirmation planned on the older table can get `RATE_MISMATCH`. The record stays provisional, and the next plan on the new table confirms it. |

## 5. Balance computation

### 5.1 Formula

Sign convention from the glossary: + means the member is owed. - means the member owes.

```text
balance(m) =   sum over expenses e of basePaid(e, m)
             - sum over expenses e of baseShare(e, m)
             + sum over settlements s with s.from == m of s.baseAmount
             - sum over settlements s with s.to   == m of s.baseAmount
```

| Rule | Value |
|---|---|
| Inputs | Current projection of the event log (D04). Rolled back expenses do not count. |
| Currency | Base currency only. Settlements in other currencies convert as in section 4: `baseAmount = convert(amount, rate)`, checked like an expense total (BASE_MATCHES_RATE). A provisional settlement rate is replaced as in section 4.5. |
| Invariant | `sum over all members of balance(m) == 0`, always. |
| Why | Each expense adds `+baseAmount` (payers) and `-baseAmount` (shares). Each settlement adds `+x` and `-x`. |
| Check | `computeBalances()` asserts the invariant. A failure throws `BALANCE_INVARIANT`. |

### 5.2 Settlement rules (F12)

| Rule | Value |
|---|---|
| Direction | `from` pays `to`. `from` balance goes up. `to` balance goes down. |
| Amount | Integer > 0. `from != to`. |
| Partial | Any amount is valid. It does not need to match a transfer. |
| Over-payment | Allowed. The UI warns if `x > -balance(from)` or `x > balance(to)`. The balances change sign. |
| Recompute | Transfers (section 7) are computed again from the new balances. |

### 5.3 Worked example (GBP, members A, B, C)

| Step | Event | A | B | C | Sum |
|---|---|---|---|---|---|
| 0 | Start | 0 | 0 | 0 | 0 |
| 1 | E1: A paid 90.00, equal A, B, C | +6000 | -3000 | -3000 | 0 |
| 2 | E2: B paid 60.00, equal A, B | +3000 | 0 | -3000 | 0 |
| 3 | S1: C pays A 20.00 (partial) | +1000 | 0 | -1000 | 0 |
| 4 | S2: C pays A 15.00 (over-payment by 5.00) | -500 | 0 | +500 | 0 |

After step 4 the transfer is A pays C 5.00.

### 5.4 Expenses dated in the future

An expense may have a date after today (the local date in the group time zone). Until that date it is upcoming.

| Rule | Value |
|---|---|
| Counts from | Its expense date. A linked refund (2.7) counts from the later of its own date and the date of its original, so a refund never counts alone. |
| Left out until then | Balances, transfers, summaries, budgets, and the print page |
| Still there | The Expenses list (marked Upcoming, not in the total), the log, the CSV of expenses, and the JSON copy with its control balances |
| How | `countedState(state, today)` drops upcoming expenses. The sums of 5.1 and 12.2 then run on that state. No event is written when the day comes. |
| Foreign currency | The rate stays provisional until the date has a final rate (4.5). |

---

## 6. Roster

### 6.1 Active periods (D14)

| Rule | Value |
|---|---|
| Period | `{ join: Date, leave: Date or null }`. Both dates inclusive. `null` means still active. |
| Several periods | Allowed. Periods of one member must not overlap. |
| Active on D | `join <= D` and (`leave == null` or `D <= leave`) for some period. |
| Join date | The first join date can move, earlier or later. No expense, share or balance changes with it. Expenses that fall outside are listed first. |
| Delete | Not possible. A member stays in history. |

### 6.2 Default participants on date D (D15)

```mermaid
flowchart TD
  A["New expense on date D"] --> B{"Preset selected?"}
  B -- "No" --> C["Participants = members active on D, equal split"]
  B -- "Yes" --> D["Take preset members"]
  D --> E{"All preset members active on D?"}
  E -- "Yes" --> F["Use preset weights"]
  E -- "No" --> G{"At least 1 preset member active on D?"}
  G -- "Yes" --> H["Drop inactive members. Rescale weights."]
  G -- "No" --> I["Fallback: equal split among members active on D. Show warning."]
  C --> J["User can edit before save"]
  F --> J
  H --> J
  I --> J
```

### 6.3 Preset rescale rule (F07)

| Rule | Value |
|---|---|
| Preset kinds | percent and weight only. An exact-amount preset cannot fit other totals. |
| Storage | Percent presets store basis points. Weight presets store thousandths. |
| Rescale | Remove inactive members. Weights stay unchanged. Percents are rescaled to 100% with `allocate()`, so the stored split still obeys the percent sum rule. |
| Saved preset | The preset itself does not change. |

Example: preset A 50%, B 30%, C 20%. C is not active. Total EUR 99.99.

| Member | Weight | Remainder (of 80) | Share |
|---|---|---|---|
| A | 50 | 30 | 6249 |
| B | 30 | 50 | 3750 |
| Sum | 80 | | 9999 |

### 6.4 Pro-rata rule for a recurring bill (optional, per bill)

A recurring bill can set `proRata: true`. Then each weight is multiplied by the active days in the billing period.

| Rule | Value |
|---|---|
| Billing period | From run date `k` to the day before run date `k+1` (section 8), inclusive |
| Active days | Count of days in the period on which the member is active (section 6.1) |
| Weight | `baseWeight(m) x activeDays(m)`. `baseWeight` is 1 for equal or the preset weight. |
| Zero days | Weight 0, share 0 |
| Allocation | `allocate(total, members, weights)` |

Worked example: rent GBP 1,500.00 for July 2027 (31 days). A and B are active all month. C moves in on 10 July.

| Member | Active days | Equal weight | Share (equal) | Preset weight 50/30/20 | Share (preset) |
|---|---|---|---|---|---|
| A | 31 | 31 | 55357 | 1550 | 79623 |
| B | 31 | 31 | 55357 | 930 | 47774 |
| C | 22 (10 to 31 July) | 22 | 39286 | 440 | 22603 |
| Sum | | 84 | 150000 | 2920 | 150000 |

### 6.5 Leaving member with a non-zero balance

| Rule | Value |
|---|---|
| Leave | Allowed with any balance. The UI shows a warning with the balance. |
| Balance | Not changed by the leave. Old expenses stay. |
| Simplification | The member stays in section 7 until the balance is 0. |
| Settlement | Settlements to or from an inactive member are allowed. |
| New expenses | Not a default participant after the leave date. A user can add the member manually. The UI warns. |

---

## 7. Debt simplification

### 7.1 Overview (D16)

```mermaid
flowchart TD
  A["Balances for each member (section 5)"] --> B["Remove members with balance 0"]
  B --> C{"n = count of non-zero members"}
  C -- "n == 0" --> D["No transfers"]
  C -- "1 to 20" --> E["Exact: subset DP finds the max count of zero-sum subgroups"]
  C -- "more than 20" --> F["Greedy on all members"]
  E --> G["Greedy inside each subgroup"]
  G --> H["Sort transfers by from ID, then to ID"]
  F --> H
```

### 7.2 Why minimum transfers = n - k

Let `n` be the count of non-zero members. Let `k` be the maximum count of disjoint zero-sum subgroups that cover all of them.

| Step | Statement |
|---|---|
| 1 | Draw the transfers as a graph. Members are nodes. Transfers are edges. |
| 2 | Each connected component settles to zero inside itself. So each component is a zero-sum subgroup. |
| 3 | A component with `s` nodes needs at least `s - 1` edges. |
| 4 | So transfers >= sum of `(s_i - 1)` = `n - c`, where `c` is the component count. `c <= k`. So transfers >= `n - k`. |
| 5 | A zero-sum subgroup of size `s` can settle with `s - 1` transfers (greedy, 7.4). |
| 6 | So `n - k` transfers are enough. The minimum is exactly `n - k`. |

### 7.3 Exact method: subset DP

```text
exactTransfers(balances):
  ids = members with balance != 0, sorted by member ID ascending
  n   = len(ids)                                   // n <= 20
  full = (1 << n) - 1
  sum[0] = 0
  for mask in 1..full:
    i = lowest set bit of mask
    sum[mask] = sum[mask without i] + balance[ids[i]]
  dp[0] = 0
  for mask in 1..full:
    best = -1; choice[mask] = -1
    for i in 0..n-1 (ascending):
      if bit i in mask and dp[mask without i] > best:
        best = dp[mask without i]; choice[mask] = i
    dp[mask] = best + (sum[mask] == 0 ? 1 : 0)
  // dp[full] = k. Reconstruct the subgroups:
  groups = []; current = []; mask = full
  while mask != 0:
    i = choice[mask]; current.append(ids[i])
    mask = mask without i
    if sum[mask] == 0: groups.append(current); current = []
  transfers = concat(greedyTransfers(g) for g in groups)
  return sortByFromThenTo(transfers)            // count = n - k
```

| Item | Value |
|---|---|
| Time | O(2^n x n). For n = 20: about 21 million steps. |
| Memory | `sum` as `BigInt64Array` (8 MB), `dp` and `choice` as `Uint8Array` (1 MB each) at n = 20. |
| Limit | n <= 20 non-zero members (D16). Members with balance 0 do not count. |
| Determinism | Ascending `i`, strict `>` comparison, IDs sorted. Same input gives the same groups. |

### 7.4 Greedy method

```text
greedyTransfers(balances):
  b = copy of balances without zeros
  transfers = []
  while some b[m] > 0:
    c = creditor with max b[c]; tie: lowest member ID
    d = debtor   with min b[d]; tie: lowest member ID
    x = min(b[c], -b[d])
    transfers.append({ from: d, to: c, amount: x })
    b[c] -= x; b[d] += x
  return transfers
```

| Property | Value |
|---|---|
| Steps | Each step sets at least 1 balance to 0. The last step sets 2. So transfers <= n - 1. |
| Time | O(n^2), or O(n log n) with two heaps |
| Use | Inside each exact subgroup, and alone when n > 20 |

### 7.5 Worked example: greedy uses more transfers

Balances (GBP): A +40.00, B +60.00, C -40.00, D -30.00, E -30.00. Sum 0.

| Step | Greedy pick | Transfer | A | B | C | D | E |
|---|---|---|---|---|---|---|---|
| 0 | | | 4000 | 6000 | -4000 | -3000 | -3000 |
| 1 | B (max), C (min) | C pays B 4000 | 4000 | 2000 | 0 | -3000 | -3000 |
| 2 | A, D (tie D, E: D wins) | D pays A 3000 | 1000 | 2000 | 0 | 0 | -3000 |
| 3 | B, E | E pays B 2000 | 1000 | 0 | 0 | 0 | -1000 |
| 4 | A, E | E pays A 1000 | 0 | 0 | 0 | 0 | 0 |

Exact: the DP finds k = 2 subgroups, {A, C} and {B, D, E}. Transfers = 5 - 2 = 3.

Greedy result, 4 transfers:

```mermaid
flowchart LR
  C1["C: -40.00"] -->|"40.00"| B1["B: +60.00"]
  D1["D: -30.00"] -->|"30.00"| A1["A: +40.00"]
  E1["E: -30.00"] -->|"20.00"| B1
  E1 -->|"10.00"| A1
```

Exact result, 3 transfers:

```mermaid
flowchart LR
  C2["C: -40.00"] -->|"40.00"| A2["A: +40.00"]
  D2["D: -30.00"] -->|"30.00"| B2["B: +60.00"]
  E2["E: -30.00"] -->|"30.00"| B2
```

### 7.6 Determinism rules

| # | Rule |
|---|---|
| R1 | Input balances are sorted by member ID ascending before any step. |
| R2 | DP picks the lowest index on equal `dp` values. |
| R3 | Greedy ties: largest absolute balance first, then lowest member ID. |
| R4 | Output transfers are sorted by `from` ID, then `to` ID. |
| R5 | Client and server run the same `packages/core` version. The sync protocol sends the core version. |

### 7.7 Constraint note

| Topic | Value |
|---|---|
| Behaviour | Simplification can make a transfer between two members who never shared an expense. |
| Status | Accepted behaviour. Net balances are the same, so the result is fair. |
| Future option | "Direct debts only" mode: transfers only between members with a shared expense. Not in scope. Not specified here. |

---

## 8. Recurring schedule maths

### 8.1 Rules (D18)

| Rule | Value |
|---|---|
| Anchor | The start date of the bill. All runs derive from the anchor, never from the previous run. |
| Daily | `run(k) = anchor + k days` |
| Weekly | `run(k) = anchor + 7k days` |
| Monthly | Month `anchor.month + k`. Day = `min(anchor.day, daysInMonth)`. |
| Yearly | Year `anchor.year + k`, same month. Day = `min(anchor.day, daysInMonth)`. |
| Day 29 to 31 | Clamp to the last day of short months. The next month returns to the anchor day. |
| 29 February | Yearly anchor on 29 February posts on 28 February in non-leap years. |
| End date | Optional. No run after the end date. |
| Time zone | Group IANA time zone. A run is due when the local date in that zone is >= the run date. |
| DST | Date maths only. No hour arithmetic. Clock changes have no effect. |
| Expense date | The run date, not the posting date. |

### 8.2 Catch-up and idempotency

```text
postDueRuns(bill, nowUtc):
  today = localDate(nowUtc, group.timeZone)
  k = bill.lastPostedIndex + 1
  while run(bill, k) <= today and (bill.end == null or run(bill, k) <= bill.end):
    key = bill.id + ":" + isoDate(run(bill, k))         // idempotency key
    insert expense event with key                       // unique index on key
    on unique conflict: skip (already posted)
    k = k + 1
  bill.lastPostedIndex = k - 1
```

| Rule | Value |
|---|---|
| Idempotency key | `(billId, run date)`. A unique database constraint rejects a second post. |
| Catch-up | The worker posts every missed run in date order. Each run has its own expense date. |
| Roster | Default participants use the run date (D15), so a catch-up run uses the roster of its own date. |
| Rate | The rate locks on the run date (D11). The run stores the published date of that rate as `rate_date` (section 4.1). |

### 8.3 Examples

| Frequency | Anchor | Runs k = 0 to 4 |
|---|---|---|
| Weekly | 2026-12-04 (Fri) | 2026-12-04, 2026-12-11, 2026-12-18, 2026-12-25, 2027-01-01 |
| Monthly | 2027-01-31 | 2027-01-31, 2027-02-28, 2027-03-31, 2027-04-30, 2027-05-31 |
| Monthly | 2027-11-30 | 2027-11-30, 2027-12-30, 2028-01-30, 2028-02-29, 2028-03-30 |
| Yearly | 2024-02-29 | 2024-02-29, 2025-02-28, 2026-02-28, 2027-02-28, 2028-02-29 |

Catch-up example: monthly anchor 2026-09-15. Last posted run 2026-09-15. The worker resumes on 2026-11-20.

| Run date | Due? | Key | Action |
|---|---|---|---|
| 2026-10-15 | Yes | `bill1:2026-10-15` | Post |
| 2026-11-15 | Yes | `bill1:2026-11-15` | Post |
| 2026-12-15 | No | | Wait |
| 2026-11-15 (retry after crash) | Yes | `bill1:2026-11-15` | Unique conflict. Skip. |

### 8.4 Further rules of the code

`packages/core/src/recurrence` uses these rules. Change them here first.

| Topic | Rule |
|---|---|
| Interval and count | Core accepts `interval` (every n days, weeks, months, or years) and `count` (most runs). Both are core only. The event schema does not have them yet. |
| `day_of_month` | Monthly and yearly runs aim for this day. They clamp it to the month end. Null means the anchor day. Daily and weekly bills ignore it. |
| `day_of_month` before the anchor day | The first run is in the next month (or year). No run is before the anchor. |
| Worker state | The worker can resume from the last posted run date or from `next_due`. Section 8.2 uses an index. The `recurring_bills` table stores `next_due`. Both give the same runs. |
| Pause | A paused bill posts nothing. After resume, no run before `resume_from` posts. This also skips runs that were due before the pause but never posted. |
| Foreign currency bill | The worker posts a run with the final provider rate of the run date (section 4.5, `rateIsFinal`). Until then the run waits. |
| Rate date of a run | The published date of the rate: the run date, or an earlier day in the look-back window. Example: a Saturday run stores Friday's rate and `rate_date` Friday. A provider rate date outside that window is `EXPENSE_INVALID`. |
| Item split | A recurring bill cannot use an item split. A receipt does not repeat. |
| Pro-rata with an exact split | Not supported. Section 6.4 gives base weights for equal and preset splits only. |
| Exact split with an inactive member | Fallback: equal split among the members active on the run date. |
| Rate fields | Same currency: rate `1`, rate source `provider`, no `rate_date`, base amounts equal amounts. |
| IDs of a posted run | Event ID and expense ID derive from group, bill, and run date. A second worker run makes the same IDs. |
| ID order | The time part of these UUIDv7 IDs is the run date at 00:00 UTC. They sort by run date, not by creation time (D06). |

---

## 9. Property tests

Each property runs in Vitest with fast-check. Generators use random members (1 to 25), currencies (exponents 0, 2, 3), and amounts in the full range.

| # | Area | Property | Statement |
|---|---|---|---|
| P1 | Allocate | Sum | `sum(allocate(T, ids, w)) == T` for all valid inputs |
| P2 | Allocate | Bound | `abs(share(i) - T x w(i) / W) < 1` for each i |
| P3 | Allocate | Zero weight | `w(i) == 0` implies `share(i) == 0` |
| P4 | Allocate | Sign mirror | `allocate(-T, ids, w) == -allocate(T, ids, w)` |
| P5 | Allocate | Order independence | Shuffled input order gives the same share for each member ID |
| P6 | Allocate | Monotone | `w(i) > w(j)` implies `share(i) >= share(j)` for `T >= 0` |
| P7 | Split | Equal fairness | Equal shares differ by at most 1 minor unit |
| P8 | Item | Sum | Item split shares sum to the receipt total and are never negative, with discount lines, service, tax included or not, in 0, 2, and 3 decimal currencies |
| P9 | Item | Unassigned | Any unassigned line makes the receipt open: it cannot count, and member totals plus the open part still equal the receipt total |
| P10 | Currency | Base sum | Base shares and base payer lines each sum to `baseAmount` |
| P11 | Currency | Rate 1 | Same currency gives base values equal to original values |
| P12 | Balance | Zero sum | `sum(balances) == 0` after any event sequence |
| P13 | Balance | Refund cancel | An expense plus its mirror refund leaves all balances unchanged |
| P14 | Balance | Settlement | A settlement of x changes `from` by +x, `to` by -x, others by 0 |
| P15 | Simplify | Preserve | Applying the transfers to the balances gives 0 for every member |
| P16 | Simplify | Bound | `count(transfers) <= n - 1` for both methods |
| P17 | Simplify | Optimal | `count(exact) <= count(greedy)` |
| P18 | Simplify | Exact = brute force | For n <= 8, exact count equals a brute-force minimum |
| P19 | Simplify | Positive | Every transfer amount > 0 and `from != to` |
| P20 | Simplify | Determinism | Same balances in any input order give identical transfer lists |
| P21 | Roster | Rescale | Preset rescale shares sum to the total and inactive members get 0 |
| P22 | Roster | Pro-rata | Member with 0 active days gets 0. Full-period members with equal weights differ by at most 1. |
| P23 | Schedule | Clamp | Every monthly run day is `min(anchor.day, daysInMonth)` |
| P24 | Schedule | No drift | `run(k)` from the anchor equals the same date for any catch-up start |
| P25 | Schedule | Idempotent | Running `postDueRuns` twice posts each key once |
| P26 | Import | Rebuild | For any nets that sum to 0 and any cost: `paid(i) - owed(i) == net(i)`, both lists sum to the amount, no mixed signs |
| P27 | Import | Balances | A random ledger written as a Splitwise file and imported gives, per currency, each member's total balance row exactly, after a fold with the real projection |
| P28 | Import | Idempotent | The same file, options, and ID sequence give an equal plan, events included |
| P29 | Import | Zero sum | After import, balances sum to 0 per currency and in the base currency |
| P30 | Item | Fairness | Each member part of discount, tax, service (in proportion), and tip differs from its exact proportion of `s(m)` by less than 1 minor unit |
| P31 | Item | Receipt payload | A built receipt expense (open or counted, any rate) passes every invariant; shares and base shares sum exactly; an open receipt has shares equal to its payers |
| P32 | Assign | Convergence | Concurrent `expense.items_assigned` events in any seq order give, for each line and member, the last row by seq; every way into the fold gives the same state; balances sum to 0 |
| P33 | Assign | Commute | Two seq orders that keep the order of rows on the same line and member give the same lines and shares |
| P34 | Item | Service split | The service parts sum to the service. `equal`: parts of members with an item differ by at most 1 minor unit, and the others get 0. `member`: that member gets all of it. An absent rule gives exactly the shares of `proportional` and of the item split before the field existed. Core equals the plain reference for every rule |

---

## 10. Splitwise import

F13. Code: `packages/core/src/import`. Tests: `packages/core/test/import`. Sample files: `tests/fixtures/splitwise`.

### 10.1 Pipeline

```mermaid
flowchart TD
  A["File bytes or text"] --> B["parseCsv: strict RFC 4180, hard limits"]
  B -->|"file error"| X["Stop: one issue with line and column"]
  B --> C["parseSplitwiseCsv: header, rows, total rows"]
  C -->|"bad row"| R["Row error with line. Row left out."]
  C --> D["suggestMemberMapping"]
  D --> E["Wizard: user maps members and gives rates"]
  E --> F["planSplitwiseImport"]
  R --> F
  F --> G{"Any blocker?"}
  G -->|"yes"| H["Plan for preview. No events."]
  G -->|"no"| I["Plan with events: members, expenses, settlements, import.committed"]
  I --> J["Push the batch in pushes of at most 200 events, import.committed last. The projection applies it on import.committed."]
```

### 10.2 File shape

| Part | Content |
|---|---|
| Header | `Date, Description, Category, Cost, Currency`, then one column for each member. Names compared without case and outer spaces. |
| Row | One expense or payment. Each member cell is the member's net for the row: `+` means owed, `-` means owes. The nets of a row sum to 0. |
| Payment row | Category `Payment`. Description like `Ana paid Ben`. |
| Total row | Description `Total balance`. One row for each currency. Holds each member's balance in that currency. |
| Blank rows | Ignored. Splitwise writes one after the header and one before the totals. |
| Amounts | Plain decimals read digit by digit to minor units by the currency exponent (section 1.2). Extra fraction digits must be zeros (`1500.00` JPY is 1500). No `+`, no grouping, no exponent. |
| Dates | `YYYY-MM-DD`, years 2000 to 2100. |
| Text cells | Plain text. Never evaluated. `=`, `+`, `-`, `@` at the start stay as typed. |

| Limit (`packages/schema/src/limits.ts`) | Value | When over |
|---|---|---|
| `MAX_IMPORT_FILE_BYTES` | 5 MiB (UTF-8) | File stops: `FILE_TOO_LARGE` |
| `MAX_IMPORT_ROWS` | 10,000 records, header and blank lines included | File stops: `TOO_MANY_ROWS` |
| `MAX_IMPORT_COLUMNS` | 5 + 200 members | File stops: `TOO_MANY_COLUMNS` |
| `MAX_IMPORT_CELL_LENGTH` | 1,000 code units | File stops: `CELL_TOO_LONG` |
| `MAX_IMPORT_ROW_ERRORS` | 100 | File stops: `TOO_MANY_ROW_ERRORS` |

| CSV rule (RFC 4180, strict) | Detail |
|---|---|
| Line ends | CRLF or LF. A CR alone outside quotes is `BARE_CR`. |
| Byte order mark | One leading BOM is removed. |
| Quotes | `""` inside a quoted cell is one quote. Quoted cells may hold commas and line breaks. |
| Errors | Unclosed quote, text after a closing quote, or a quote inside an unquoted cell stop the file. |
| Encoding | Bytes must be valid UTF-8 (`FILE_NOT_UTF8`). |
| Lines | Each record keeps the line where it starts, so errors name the line the user sees in an editor. |

### 10.3 Rebuild rule: who paid and who owes

Splitwise exports only each member's net for a row, not the payer and the shares. The importer picks the simplest lines that give every net exactly.

```mermaid
flowchart TD
  A["Row: cost C, nets n(i)"] --> B["s = sign of C (C >= 0 gives 1). m(i) = s x n(i)"]
  B --> C["P = members with m(i) > 0. S = sum of m(i) over P"]
  C --> D{"S == 0?"}
  D -->|"yes"| E["Skip: ZERO_NET, or ZERO_COST when C is 0"]
  D -->|"no"| F{"abs(C) >= S?"}
  F -->|"yes"| G["Members in P paid. Extra E = abs(C) - S is owed by P in proportion to m(i), with allocate()"]
  F -->|"no"| H["Amount becomes S. paid(i) = m(i) for P. Warning AMOUNT_ADJUSTED"]
  G --> I["Multiply every value by s"]
  H --> I
```

| Case | paid(i) | owed(i) | Amount |
|---|---|---|---|
| i in P, `abs(C) >= S` | `m(i) + e(i)` | `e(i)` | `abs(C)` |
| i not in P | 0 | `-m(i)` | |
| i in P, `abs(C) < S` | `m(i)` | 0 | S |
| Refund (C < 0) | same, times -1 | same, times -1 | negative (D31) |

`e(i)` is `allocate(E, P, m)`: largest remainder, ties by column order (G4, G5).

| Guarantee | Why |
|---|---|
| `paid(i) - owed(i) == n(i)` for every member | By construction. Checked by property P26. |
| `sum(paid) == sum(owed) == amount` | `sum(m over P) + E == abs(C)`, and the nets sum to 0. |
| No mixed signs | All values are 0 or have the sign of C. |
| Split | Equal split when its shares (section 2.1) equal the owed amounts exactly. Otherwise an exact split with the owed amounts. |
| Payers | Every member with `paid != 0`. Several payers use the multi-payer model (section 2.5). |

| Worked example (GBP) | Nets | Cost | paid | owed | Split |
|---|---|---|---|---|---|
| One payer, equal | A +40.00, B -20.00, C -20.00 | 60.00 | A 60.00 | A 20.00, B 20.00, C 20.00 | equal |
| Thirds, Splitwise put the extra cent on B | A +6.67, B -3.34, C -3.33 | 10.00 | A 10.00 | A 3.33, B 3.34, C 3.33 | exact (our equal split gives the cent to the lowest member ID) |
| Two payers | A -50.00, B +40.00, C +10.00 | 150.00 | B 120.00, C 30.00 | A 50.00, B 80.00, C 20.00 | exact |
| Refund | A -20.00, B +10.00, C +10.00 | -30.00 | A -30.00 | A -10.00, B -10.00, C -10.00 | equal |
| Cost too small | A +5.00, B -5.00 | 1.00 | A 5.00 | B 5.00 | exact, amount 5.00, warning |

| Limit of the rule | Effect |
|---|---|
| Real payers are not known for several payers | Paid and owed lines can differ from what was typed in Splitwise. Every balance is still exact. |
| A row whose nets are all 0 (someone paid for only themselves) | Skipped with `ZERO_NET`. Spending summaries (F15) miss it. |
| Splitwise rounding | Kept as an exact split. The split method shown is "exact", not "equal". |

### 10.4 Payment rows

| Payment row nets | Result |
|---|---|
| One `+x`, one `-x`, rest 0 | `settlement.created` from the `+x` member to the `-x` member, amount `x`, method `manual` (section 5.2: `from` goes up by x). |
| Cost differs from `x` | Settlement of `x`. Warning `PAYMENT_AMOUNT_DIFFERS`. |
| Any other shape | Imported as an expense with the rule in 10.3. Warning `PAYMENT_AS_EXPENSE`. |
| Foreign payment worth less than 1 base minor unit at the given rate | Imported as an expense, because a settlement needs a base amount of 1 or more. Warning `PAYMENT_TOO_SMALL`. |

### 10.5 Foreign currency rule

An import has no provider rate for past dates, and the source file holds balances per currency, not converted ones.

| Row currency | Rate fields | Base amounts |
|---|---|---|
| Group base currency | `rate: "1"`, `rate_source: provider`, no `rate_date` (same as a device) | Equal to the amounts (I12) |
| Any other currency | One manual rate for each currency, typed by the user in the wizard. `rate_source: manual`, no `rate_date` (section 4.1) | `convertExpenseLines` (section 4.3): the total once, lines with `allocate()` |
| Rate missing | Blocker `RATE_MISSING`. `requiredRates(file, base)` lists the codes. | |
| Rate not usable (`parseRate` fails) | Blocker `RATE_INVALID` | |

| Why this rule | Detail |
|---|---|
| Exact source balances | Balances in the original currency do not depend on the rate. They equal the total rows exactly (10.6). |
| Same events as a device | A device that types a rate makes the same fields. The rate can be edited later like any manual rate. |
| No fake precision | One rate for each currency is honest about what the file does not hold. A rate for each date would need data the file does not have. |
| Base balances | Each row rounds once (section 4.3), so a base balance can differ from `total x rate` by up to 1 minor unit for each row. The plan shows the base balances it will create (`baseBalances`). |

Worked example: EUR 200.00, A paid, equal A and B, rate 0.85 into GBP. Base amount 170.00. Payer A 170.00. Shares 85.00 and 85.00. Base balances A +85.00, B -85.00. EUR balances A +100.00, B -100.00, equal to the EUR total row.

### 10.6 Balance check

| Check | For each currency and member column | Blocker when it fails |
|---|---|---|
| File is consistent | Sum of the column over the rows that were read == the "Total balance" row | `TOTAL_MISMATCH` |
| Import is exact | Balance change from the planned events (paid - owed, settlement +x and -x) == column sum | `BALANCE_MISMATCH` |
| Total row missing | No check against the total. Warning `TOTAL_MISSING`. | |

A row error leaves the row out, so its file has a `ROW_ERROR` blocker and usually also a `TOTAL_MISMATCH`. After the import, the projection gives the same numbers per original currency (the import tests check this with original amounts, not base amounts).

### 10.7 Events and IDs

```mermaid
sequenceDiagram
  participant W as Wizard
  participant P as planSplitwiseImport
  participant S as Server
  W->>P: file, mapping, rates, context, nextId
  P->>P: nextId: batch, new members, rows, then each event
  P-->>W: plan (ready, tables, events)
  loop Pushes of at most 200 events, in plan order
    W->>S: push a part of the batch
    S-->>W: stored, hidden (staged)
  end
  W->>S: push import.committed with event_count
  S-->>W: stored. The batch is visible.
  Note over S: Core stages batch events and applies them on import.committed
```

| Event | Count | Notes |
|---|---|---|
| `member.added` | One for each column mapped "new" | Join date = earliest row date (D14). No payment handles. |
| `expense.created` | One for each expense row | Title from the description (shortened to 200, or `Splitwise expense` when unusable). Category from 10.8. Note null. Items empty. |
| `settlement.created` | One for each clean payment row | Note null. |
| `import.committed` | One, last | `source: splitwise`, `file_sha256`, `event_count` = the other events. |

Every event has `batch_id` = the batch ID, `base_version` 0, and the importing member as author (D29). Every event passes `ClientEvent` and the core invariants. A batch rollback archives the new members (D30).

### 10.8 Categories

| Splitwise category | Seed category |
|---|---|
| Dining out | eating-out |
| Groceries, Liquor, Food and drink - Other | food |
| Rent, Mortgage | rent |
| Household supplies, Furniture, Maintenance, Cleaning, Pets, Services, Home - Other | household |
| Electricity, Heat/gas, Water, Trash, Utilities - Other | utilities |
| TV/Phone/Internet | internet |
| Parking, Car, Bus/train, Taxi, Bicycle, Transportation - Other | transport |
| Gas/fuel | fuel |
| Plane | travel |
| Hotel | accommodation |
| Games, Movies, Music, Sports, Entertainment - Other | entertainment |
| Medical expenses | health |
| Gifts | gifts |
| Clothing | clothing |
| Anything else, empty, or another language | other |

### 10.9 API for the wizard

| Function | Input | Output |
|---|---|---|
| `parseSplitwiseCsv(input, limits?)` | File text or bytes | `{ ok: true, file: SplitwiseFile }` or `{ ok: false, error: ImportIssue }` |
| `suggestMemberMapping(file, existingMembers)` | Parsed file, group members | `MemberMapping[]`, one for each column |
| `requiredRates(file, baseCurrency)` | Parsed file | Currency codes that need a rate |
| `planSplitwiseImport(file, options)` | `SplitwiseImportOptions` | `ImportPlan` |

| `ImportPlan` field | Use in the preview |
|---|---|
| `ready`, `blockers` | Confirm is enabled only when `ready`. Each blocker has a code, line, column, and fixed message. |
| `warnings` | Shown before Confirm. |
| `members` | Column, Splitwise name, action (`create`, `map`, `skip`), member ID, name. |
| `counts` | Rows, expenses, settlements, skipped, row errors, members, events. |
| `dateRange` | Earliest and latest row date. |
| `currencies` | One table for each currency: rate, total row, column sum, imported, match. |
| `baseBalances` | Balance change in the base currency. Null while a rate is missing. |
| `rows`, `skipped` | Line, kind, entity ID, date, amount, split; skipped lines with reasons. |
| `events` | The batch to push on Confirm. Empty when not ready. |

All issue messages are fixed texts. They never contain text from the file, so the wizard can show them as plain text.

### 10.10 Pushing a batch

A push holds at most `MAX_PUSH_EVENTS` (200) events. A batch can hold more, so it goes in several pushes. Data model section 4 has the rules. This is what the wizard does.

```mermaid
stateDiagram-v2
  [*] --> Open : first batch event stored
  Open --> Open : more batch events, any push
  Open --> Committed : import.committed, event_count right
  Open --> Closed : batch.rolled_back (abandoned)
  Committed --> RolledBack : batch.rolled_back
  Committed --> [*]
  Closed --> [*]
  RolledBack --> [*]
```

| Step | Wizard |
|---|---|
| Before the first push | Check `head_seq` (`GET /v1/groups/{id}`) plus the plan events against the event quota. The client cannot read the quota; `MAX_EXPORT_EVENTS` (100,000) is the default of `quota.maxEventsPerGroup`. Stop with a message when the plan does not fit. |
| Push | Put every plan event in the outbox in plan order, `import.committed` last. The sync engine sends them in pushes of 200. All events have the same author and device. |
| Crash or offline | The outbox keeps the rest. The same event IDs go again. A stored event is `duplicate`. |
| A refused part | The commit cannot pass (count). Send `batch.rolled_back` with `base_version` 0 to close the batch, then plan again with a new batch ID. |
| Undo after the commit | `batch.rolled_back` with the batch version as `base_version` (section 5c of the data model). |

| Limit | Value | Push code |
|---|---|---|
| Events in one batch, commit not counted | `MAX_IMPORT_BATCH_EVENTS` = `MAX_IMPORT_ROWS` + `MAX_MEMBERS_PER_GROUP` = 10,200. A Splitwise file gives at most 9,999 rows plus 200 new members, so a legal import always fits. | `BATCH_SIZE_LIMIT` |
| Counted bytes in one batch | `quota.maxBatchBytes`, default 32 MiB. 10,000 rows with about 10 members in each row fit. | `BATCH_SIZE_LIMIT` |
| Open batches in one group | `quota.maxOpenBatchesPerGroup`, default 2. A batch with no new event for `quota.openBatchMaxAgeDays` (7) does not count. | `BATCH_OPEN_LIMIT` |
| Commit work | `rate.batchCommitEventsPerGroup` 20,400 and `rate.batchCommitEventsPerIp` 40,800 units an hour. A commit costs its event count, or its counted bytes / 4096 when that is more, at most 10,200. | 429 `rate_limited` with `Retry-After` |
| Group events | `quota.maxEventsPerGroup` (100,000) counts hidden events too | 413 `quota_exceeded` |

| Check of the limits | Result |
|---|---|
| Largest import against the group quota | 10,201 events is about 10 % of 100,000. An import into a group with more than about 89,800 events can stop part way with 413. The pre-check above finds this before the first push with the default quota. An operator with a lower quota is not seen by the client. |
| Largest import against the storage quota | About 1 KiB of counted bytes for each event, so about 10 MiB of the 100 MiB group limit. |
| Hidden events in memory | At most 2 fresh open batches of 10,200 events and 32 MiB for each group, on every device and in the server cache. Batches older than 7 days stop counting toward the cap, so an abandoned import can add one more batch each week until a member closes it. |
| Largest import against the commit budget | 10,200 events cost 10,200 units, half the hourly group budget. Measured: 10,200 events with 12 members in each row (30.3 MiB counted) apply in about 0.6 s. |
| Close an unfinished import | Any member, on any device, may send `batch.rolled_back` for an open batch (trust model: any member can undo any change). |

### 10.11 Security notes

| Risk | Rule |
|---|---|
| Huge or deep input | Byte, record, column, cell, and error limits stop the file early. The reader is linear. |
| CSV formula injection | Import keeps `=`, `+`, `-`, `@` as text and never evaluates. The CSV export must neutralise cells that start with these characters (or tab, CR) before it writes them, because imported titles and names reach spreadsheets through export. |
| Invalid text | Titles and names pass the schema `label` rule. A title that fails is replaced; a name that fails is a blocker. |
| Money | No floats. Amounts are read with `bigint` and checked against the money limit. |

### 10.12 Sample files and tests

| File in `tests/fixtures/splitwise` | Covers |
|---|---|
| `simple-3-members.csv` | Equal splits, one payer, a two member split |
| `thirds.csv` | Rounding: 10.00 / 3, 0.01 and 0.02 among 3 |
| `multi-currency.csv` | EUR, GBP, JPY (exponent 0), KWD (exponent 3), one total row each |
| `payments.csv` | Settlements, partial payment, two payers, negative cost |
| `names-and-formulas.csv` | BOM, CRLF, names with commas and quotes, formula text, line break in a cell |
| `malformed-rows.csv` | Row errors: date, formula cost, nets not 0, too precise, column count, currency |
| `broken-quote.csv` | Unclosed quote stops the file |
| Very large file | Generated in `large.test.ts`, never stored |

| Known gap | Detail |
|---|---|
| Header language | Only the English export is read. Other languages give `HEADER_INVALID`. |
| Real payers | See the limits in 10.3. |

## 11. Settle Up import

F13. Code: `packages/core/src/import/settleup`. Tests: `packages/core/test/import/settleup*`. Sample files: `tests/fixtures/settleup`.

> Checked against one real Settle Up export (Dec 2026): UTF-16 LE with a byte order mark, every cell quoted, a `Timezone` column after `Date & time`, `Type` always `expense` when the group never used Settle Up's own transfers, and the `Category` cell often a single space. The reader decodes UTF-16 when the file starts with its byte order mark. The UI note on the file step still asks members to check the preview carefully.

### 11.1 Pipeline

```mermaid
flowchart TD
  A["File bytes or text"] --> D0["detectImportSource: splitwise, settleup, or unknown"]
  D0 --> B["parseCsv: same strict reader and limits as Splitwise"]
  B -->|"file error"| X["Stop: one issue with line and column"]
  B --> C["parseSettleUpCsv: header by name, one row per transaction"]
  C -->|"bad row"| R["Row error with line. Row left out."]
  C --> D["suggestMemberMapping on the union of names"]
  D --> E["Wizard: user maps members. Rates only where the file has none."]
  E --> F["planSettleUpImport"]
  R --> F
  F --> G{"Any blocker?"}
  G -->|"yes"| H["Plan for preview. No events."]
  G -->|"no"| I["Same ImportPlan as Splitwise. import.committed last, source settleup."]
```

### 11.2 File shape

| Column | Required | Content |
|---|---|---|
| `Who paid` | yes | One name, or several names separated by `;` |
| `Amount` | yes | One amount for each payer, separated by `;`, same order |
| `Currency` | yes | ISO 4217 code |
| `For whom` | yes | One or more names separated by `;` |
| `Split amounts` | no | One amount for each name in `For whom`. Empty means an equal split. |
| `Purpose` | no | Title text |
| `Category` | no | Often one emoji (11.8) |
| `Date & time` | yes | Date and optional time (below) |
| `Timezone` | no | Known and not used: the date part of `Date & time` is kept as written |
| `Exchange rate` | no | Rate to the main currency of the Settle Up group (11.5) |
| `Converted amount` | no | Amount in the main currency. Used only to find the rate direction. |
| `Type` | no | `expense`, `transfer`, or `income`. Empty means `expense`. |
| `Receipt` | no | A URL. Never opened, never stored (11.10). |

| Header rule | Detail |
|---|---|
| Matching | Lower case, `&` read as "and", only letters and digits kept. `Date & time`, `date and time`, and `DATE_AND_TIME` are the same. |
| Other names | `Paid by` for Who paid, `Paid for` for For whom, `Description` for Purpose, `Date` for Date & time. |
| Order | Any order. Each known column at most once, or `HEADER_INVALID`. |
| Encoding | UTF-8, or UTF-16 LE/BE when the file starts with that byte order mark (the real export is UTF-16 LE). Anything else is `FILE_NOT_UTF8`. |
| Unknown columns | Ignored. Warning `COLUMN_IGNORED` with the column number. |
| Short rows | A row may leave out trailing optional cells. More cells than the header is `COLUMN_COUNT`. |

| Cell rule | Detail |
|---|---|
| Amounts | Same digit by digit reader as Splitwise (10.2). Minor units by the currency exponent. No floats. |
| Names | Trimmed, NFC. Compared exactly, so `Ana` and `ana` are two people. A name cannot hold `;`. |
| Dates | `YYYY-MM-DD`, `YYYY-MM-DD HH:mm`, `YYYY-MM-DD HH:mm:ss`, or ISO with `T`, fractions, and `Z` or an offset. |
| Date kept | The written date. The time and offset are dropped, with no shift to another day. |
| Text cells | Plain text, never evaluated. |
| Members | Union of names in `Who paid` and `For whom`, in order of first use. At most 200 (`TOO_MANY_MEMBERS`). |

| Row error | When |
|---|---|
| `DATE_INVALID` | Date not in a form above, or not a real date |
| `TYPE_UNKNOWN` | Type is not `expense`, `transfer`, or `income` |
| `CURRENCY_UNKNOWN` | Not an ISO 4217 code |
| `LIST_INVALID` | No name, an empty item, a name twice in one list, or a count that does not match its names |
| `AMOUNT_INVALID`, `AMOUNT_TOO_PRECISE`, `AMOUNT_TOO_LARGE` | As in Splitwise |
| `AMOUNT_SIGNS_MIXED` | Positive and negative amounts in one row |
| `SPLIT_INVALID` | Every split amount is 0, but the amount is not |

### 11.3 Lines rule: who paid and who owes

Unlike Splitwise, the file names the payers and the shares. So the lines come straight from the file.

```mermaid
flowchart TD
  A["Row: payers p(i), participants, split amounts or empty"] --> B["T = sum of p(i)"]
  B --> C{"T == 0?"}
  C -->|"yes"| S["Skip: ZERO_COST"]
  C -->|"no"| D["weights = split amounts by size, or 1 each when empty"]
  D --> E["owed = allocate(T, participants, weights)"]
  E --> F{"Split amounts sum to T?"}
  F -->|"yes"| G["owed equals the split amounts exactly"]
  F -->|"no"| H["owed is the split scaled to T. Warning SPLIT_ADJUSTED"]
  G --> I["Income with T > 0: every value times -1"]
  H --> I
```

| Rule | Value |
|---|---|
| Paid | The payer amounts, as written. They are the money that was paid, so they decide the total. |
| Owed | `allocate(T, participants, weights)`. Ties go to the earlier name in the cell (G4). |
| Split sums to T | `allocate` gives the split amounts back unchanged. |
| Split does not sum to T | Scaled to T with a warning. This also reads split weights such as `1;1;2`. |
| Split method | Equal when our equal split (2.1) gives the same shares. Otherwise exact. |
| Payers | Every member with a non-zero paid amount (multi-payer model, 2.5). |
| Self only | "Ana paid for Ana" is imported as an expense. Splitwise had to skip it. |

| Worked example (EUR) | Paid | Split amounts | Owed | Split |
|---|---|---|---|---|
| Two payers | A 60.00, B 30.00 | A, B, C 30.00 each | A, B, C 30.00 each | equal |
| Split too large | B 10.00, C 5.00 | A, B, C, D 5.00 each (sum 20.00) | 3.75 each, warning | equal |
| Weights | A 1.00 | A, B, C `1;1;1` | A 0.34, B 0.33, C 0.33 | equal (A has the lowest ID) |
| Thirds | A 10.00 | A 3.34, B 3.33, C 3.33 | as written | equal when A has the lowest ID, else exact |

### 11.4 Row types

| Type | Shape | Result |
|---|---|---|
| `expense` | Any | `expense.created` with the lines of 11.3 |
| `expense`, negative amounts | All values 0 or negative | Refund: negative expense (2.6) |
| `transfer` | One payer, one other receiver | `settlement.created` from the payer to the receiver, amount T, method `manual` |
| `transfer`, T < 0 | One payer, one receiver | Settlement the other way, amount `-T` |
| `transfer`, split amount differs | One payer, one receiver | Settlement of T. Warning `PAYMENT_AMOUNT_DIFFERS`. |
| `transfer` to oneself | Payer is the receiver | Skip: `ZERO_NET` |
| `transfer`, other shape | Several payers or receivers | Expense with the 11.3 rule. Warning `PAYMENT_AS_EXPENSE`. |
| `transfer`, foreign, worth less than 1 base unit | One payer, one receiver | Expense. Warning `PAYMENT_TOO_SMALL`. |
| `income` | Any | Negative expense: every paid and owed value times -1 |
| `income`, negative amounts in the file | Any | Read by size: the same negative expense |

Why income is a negative expense: the person in `Who paid` received money that belongs to the group. Their balance goes down by the amount and each participant's balance goes up by their share. That is exactly a refund (2.6) with that person as the payer.

| Worked example (GBP) | Row | Balance change |
|---|---|---|
| Income | A received 30.00 for A, B, C | A -20.00, B +10.00, C +10.00 |
| Refund row | B, -6.00, for A, B, C | A +2.00, B -4.00, C +2.00 |
| Transfer | B paid A 15.00 | B +15.00, A -15.00 |

### 11.5 Foreign currency rule

```mermaid
flowchart TD
  A["Row in currency C"] --> B{"C is the group base currency?"}
  B -->|"yes"| R1["rate 1, rate_source provider"]
  B -->|"no"| M{"Manual rate for C in the wizard?"}
  M -->|"yes"| R2["Manual rate for every row in C"]
  M -->|"no"| F{"File rates usable and this row has a valid rate?"}
  F -->|"yes"| R3["File rate of the row, in our direction"]
  F -->|"no"| X["Blocker RATE_MISSING for C"]
```

| Rule | Value |
|---|---|
| Our direction | Base units for 1 unit of the row currency (4.2) |
| File direction | Found per file. "Direct" when `amount x rate` gives the converted amount. "Inverse" when `amount / rate` does. |
| Choice | The direction that more rows confirm. Direct on a tie, or when no row has a converted amount. |
| Match | Within 1 base minor unit, or 0.1 % of the converted amount if larger |
| Inverse rate | `invertRate`, rounded once to 10 significant digits (4.6) |
| Long rates | A file rate with more than 10 significant digits is rounded once, half to even |
| Stored fields | `rate_source: manual`, no `rate_date`, base amounts from `convertExpenseLines` (4.3) |
| Main currency check | A base currency row with a rate other than 1, or a converted amount other than its amount, means the file's main currency is not the group base. Then no file rate is used. Warning `FILE_RATES_IGNORED`. |
| Turn off | Option `useFileRates: false` asks for one manual rate per foreign currency |
| Converted amount does not fit | The rate is used. Warning `RATE_CONVERTED_DIFFERS`. |
| Bad rate cell | Ignored. Warning `FILE_RATE_INVALID`. The row needs a manual rate. |
| Several rates in one currency | Each row keeps its own rate. Warning `RATES_VARY_BY_ROW`. The table shows the first one. |
| Rates to ask for | `requiredSettleUpRates(file, base)`: currencies with a row that has no usable file rate |

| Worked example, group in GBP | Exchange rate | Converted | Our rate |
|---|---|---|---|
| EUR 200.00, direct file | 0.85 | 170.00 | 0.85 |
| EUR 200.00, inverse file | 1.176470588 | 170.00 | 0.8500000002 |
| USD 10.00, long rate | 0.7891234567891 | 7.89 | 0.7891234568 |
| KWD 50.000, no rate | | | Manual rate from the wizard |

Gap: when the file has no row in the base currency, the main currency check cannot run. The wizard shows each currency's rate; the user can type a manual rate to replace it.

### 11.6 Balance check

The file has no total row. So the check compares the planned events with nets computed straight from the rows.

| Check | For each currency and member | Blocker when it fails |
|---|---|---|
| Rows against the plan | `settleUpRowNets` summed over the rows == balance change of the planned lines | `BALANCE_MISMATCH` |
| Rows against the events | Same sums == paid minus owed, and settlement plus and minus, read from the built events | `BALANCE_MISMATCH` |

| `settleUpRowNets` | Detail |
|---|---|
| Independent | Its own small largest remainder split with `bigint`. It does not use the planner, `allocate`, or the event builder. |
| Formula | `paid - owed`, times -1 for income with T > 0 |
| In the plan | `columnSum` holds it. `totalRow` is null and `totalRowPresent` is false. |

After the import, the projection gives the same numbers per original currency (checked in the import tests).

### 11.7 Events and IDs

| Event | Count | Notes |
|---|---|---|
| `member.added` | One for each member mapped "new" | Join date = earliest row date (D14). |
| `expense.created` | One for each expense, income, or transfer that is not clean | Title from Purpose, or `Settle Up expense`. Note null. Items empty. |
| `settlement.created` | One for each clean transfer | Note null |
| `import.committed` | One, last | `source: settleup`, `file_sha256`, `event_count` = the other events |

IDs, batch fields, author, and push rules are the ones of 10.7 and 10.10. The plan takes IDs in the same order: batch, new members, rows, then each event.

### 11.8 Categories

| Settle Up category | Seed category |
|---|---|
| 🍔 🍕 🍽 🍴 🍝 🍜 🍣 🌮 🍟 🍺 🍻 🍷 🍸 🍹 ☕ | eating-out |
| 🛒 🥦 🍎 🥖 🧀 | food |
| 🏠 🏡 | rent |
| 🛋 🧹 🧺 🧻 🔧 🐶 🐱 | household |
| 💡 ⚡ 🔥 💧 | utilities |
| 📱 📶 🌐 💻 📺 | internet |
| 🚗 🚕 🚖 🚌 🚆 🚇 🚊 🚋 🚲 🛴 ⛴ 🅿 | transport |
| ⛽ | fuel |
| ✈ 🛫 🧳 | travel |
| 🏨 🛏 ⛺ 🏕 | accommodation |
| 🎉 🎬 🎮 🎵 🎤 🎳 🎟 🎫 🎭 ⚽ ⛷ 🏊 | entertainment |
| 💊 🏥 🩺 ⚕ | health |
| 🎁 | gifts |
| 👕 👗 👟 👖 | clothing |
| An emoji followed by a word, such as `🍔 Food` | The emoji decides |
| A word | English words such as `Food`, `Transport`, `Accommodation`, then the Splitwise names (10.8) |
| Anything else, or empty | other |

Variation selectors, joiners, and skin tones are removed before the lookup. The table is in `settleup/categories.ts`.

### 11.9 API for the wizard

| Function | Input | Output |
|---|---|---|
| `detectImportSource(input)` | File text or bytes | `'splitwise'`, `'settleup'`, or `'unknown'`, from the first non-blank record |
| `parseSettleUpCsv(input, limits?)` | File text or bytes | `{ ok: true, file: SettleUpFile }` or `{ ok: false, error }` |
| `suggestMemberMapping(file, existingMembers)` | Parsed file | `MemberMapping[]`, one for each name |
| `requiredSettleUpRates(file, base, useFileRates?)` | Parsed file | Currency codes that need a manual rate |
| `planSettleUpImport(file, options)` | `SettleUpImportOptions`: the Splitwise options plus `useFileRates` | `ImportPlan`, the same type as Splitwise |

| `ImportPlan` field | Settle Up meaning |
|---|---|
| `members[].column` | CSV column where the name was first seen (Who paid or For whom) |
| `currencies[].rate` | `1`, the manual rate, the file rate (the first one if they vary), or null when missing |
| `currencies[].members[].totalRow` | Always null: the file has no total row |
| `rows[].split` | `equal` or `exact`, as in Splitwise |

### 11.10 Security and privacy notes

| Risk | Rule |
|---|---|
| Huge or deep input | The CSV limits of 10.2. A list cell is bounded by the cell length. At most 200 names. |
| Formula text | Kept as text, never evaluated. The CSV export neutralises it (10.11). |
| Receipt URL | Never fetched, never stored, never shown. Warning `RECEIPTS_NOT_IMPORTED` gives only a count. No third-party request. |
| Messages | Fixed texts with numbers, codes, and currency codes only. No text from the file. |
| Money | No floats. `bigint` for sums, rates, and the independent check. |

### 11.11 Sample files and tests

| File in `tests/fixtures/settleup` | Covers |
|---|---|
| `simple.csv` | Equal splits, thirds, ISO and space date forms, all columns |
| `several-payers.csv` | Two payers, split that does not add up, split weights, a self only expense |
| `transfers.csv` | Settlements, part payment, self transfer, transfer to two, split differs, negative transfer |
| `income.csv` | Income, refund row, negative income |
| `multi-currency.csv` | EUR, JPY, KWD, USD; file rates, a missing rate, a long rate, receipts |
| `emoji-categories.csv` | Emoji, emoji with skin tone and variation selector, emoji with a word, words, unknown |
| `names-and-formulas.csv` | BOM, CRLF, loose header, unknown column, commas and quotes in names, formula text, line break in a cell |
| `malformed.csv` | One row for each row error |

| Test | Covers |
|---|---|
| `settleup.test.ts` | Reader, dates, detection, categories, file rates in both directions, lines and nets |
| `settleup-plan.test.ts` | Plans of every sample file folded with the real projection, mapping, options |
| `settleup-properties.test.ts` | Random ledger written as a Settle Up file: balances equal the ledger, zero sum, idempotent plan |

| Known gap | Detail |
|---|---|
| Format not confirmed | Column names, list separator, number format, date form, type words, and rate direction are expected values. A sample export is needed. |
| Decimal comma | Amounts like `12,50` are `AMOUNT_INVALID`. A localized export would need a reader option. |
| Several payers with one amount | `LIST_INVALID`. The real export may write one total; then the rule needs the sample. |
| Main currency | Not in the file. The check in 11.5 needs a base currency row. |

---

## 12. Categories and summaries

The summary (`packages/core/src/summary`) and the budget report (`packages/core/src/budget`) run on the device (D23). This section gives the category rules they share.

### 12.1 Resolving a category

| Rule | Detail |
|---|---|
| One resolver | `resolveCategory` reads every stored `category_id`: a default ID always means the default category (I25), then a custom category of the group (archived or not), else "Other". |
| Parent | A sub-category resolves with its parent (D37): a default sub-category from its seed `parent`, a custom one from `parent_id`. `categoryParentId` gives the stored ID of the parent. |
| One level | A parent is top-level (I27), so a resolved parent has no parent. |
| Default sub-categories | A fixed list in `packages/schema/src/categories.ts`: Utilities has Water, Electricity, Gas, Internet, Council tax, Phone; Transport has Fuel, Public transport, Parking. Internet and Fuel were top-level before, and keep their IDs. |

### 12.2 Totals

| Rule | Detail |
|---|---|
| Expenses counted | Not deleted, expense date in the range, not an open receipt (I21). Base amounts. Refunds reduce the totals. A linked refund (D39) has the category of its original, so it lowers the same sub-category and its parent. |
| Top level | `byCategory` has one entry for each top-level category: the expenses filed under it plus those of its sub-categories. Largest total first, ties by id. |
| Breakdown | `subcategories` of an entry lists each sub-category with expenses in the range, largest first, then the remainder (`remainder: true`): the expenses filed under the category itself. Empty when no sub-category has expenses. |
| Sums | The breakdown totals and counts sum to the entry. The entries sum to the summary total. |
| Percent | Integer hundredths of a percent by `allocate` (D10), among positive totals of one list: the top level, or one breakdown (the remainder takes part). |

### 12.3 Budgets

| Scope | Spending compared |
|---|---|
| Whole group | The summary total |
| Top-level category | Its `byCategory` total, sub-categories included |
| Sub-category | Its own breakdown entry only, never the remainder |

### 12.4 Example

Utilities: Water 30.00, Electricity 60.00, filed under Utilities itself 10.00. Food: 40.00.

| Entry | Total | Percent |
|---|---|---|
| Utilities | 100.00 | 71.43 |
| Electricity (in Utilities) | 60.00 | 60.00 |
| Water (in Utilities) | 30.00 | 30.00 |
| Other Utilities (remainder) | 10.00 | 10.00 |
| Food | 40.00 | 28.57 |

A budget of 90.00 on Utilities is over by 10.00. A budget of 25.00 on Water is over by 5.00.

### 12.5 Exports

| Export | Rule |
|---|---|
| CSV of expenses | `Category` holds the top-level name, `Sub-category` (right after it) the sub-category name, or nothing. Payments have `Payment` and nothing. `Refund of` (2.7) stays the last column. |
| JSON copy and restore | `parent_id` is mapped like every other ID; default IDs, sub-categories included, keep their value. |
| Print page | Totals by top-level category. Each expense shows "Parent › Sub". |

### 12.6 Category suggestion

The expense form and the receipt review pick a category from the description (D41). The rules are in `packages/core/src/suggest`; the word list is the data file `keywords.ts` there. Pure, on the device, no network.

| Step | Rule |
|---|---|
| Words | Accents removed, lower case, "&" read as "and", apostrophes dropped ("Sainsbury's" is "sainsburys"), every other character that is not a letter or digit splits words. |
| History key | The words without words that hold a digit (amounts, dates, references), month names, and small words ("at", "the", "for", ...), each without a plural "s" (words over 3 letters), each once, sorted. "Shop at Tesco 12/03" and "Tesco shops" have the same key. |
| History | Expenses that are not deleted, with the same key. Left out: Other (the start category, so it says nothing) and categories a picker would not offer (archived custom ones and their sub-categories). Take the latest 5 by expense date, then ID. The category most of them used wins; on a tie, the latest one. |
| Word list | Used only when the history gives nothing. An entry matches whole words, or the word with "s" or "es" added; never inside a longer word, so "bp" does not match "bpm". A word written with "*" (at least 4 letters before it) matches the start of a word: "restaurant*". Several words match in a row: "council tax". |
| Longer wins | A hit inside a longer hit is dropped: "tesco mobile" is Phone, not Food; "uber eats" is Eating out. |
| Parent and sub | A top-level category is dropped when one of its sub-categories is also hit: "Uber parking" is Parking. |
| One or none | One category left: the suggestion. None or several: no suggestion, and the form shows Other. |
| Form | While the category is not chosen by hand, each change of the description sets it to the suggestion, or back to Other. A tap on a category, the same one included, ends it for that form. A saved expense opens as chosen by hand. |

| Description | Suggestion | Why |
|---|---|---|
| Thames Water | Utilities › Water | Word list |
| Tesco | Food, or the group's own choice | History first |
| Octopus electricity | Utilities › Electricity | Sub beats parent |
| Tesco petrol | None | Two categories |
| BPM | None | Whole words only |
