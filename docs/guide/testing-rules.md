# Testing rules

These rules say what a good Balance test looks like. Each rule has an ID, a reason, a check, and a short example.

Use them when you write a test and when you review one. Before a release, check the whole suite against the [checklist](#checklist) at the end.

The [developer guide](developer-guide.md#4-run-the-tests) says how to run the tests. Section 10 lists the checks that CI runs.

| ID | Rule |
|---|---|
| [TR1](#tr1-test-behaviour-not-implementation) | Test behaviour, not implementation |
| [TR2](#tr2-check-one-source-of-truth-not-a-pinned-value) | Check one source of truth, not a pinned value |
| [TR3](#tr3-no-weak-tests) | No weak tests |
| [TR4](#tr4-a-refactor-does-not-break-a-test) | A refactor does not break a test |
| [TR5](#tr5-arrange-act-assert) | Arrange, Act, Assert |
| [TR6](#tr6-damp-not-dry) | DAMP, not DRY |
| [TR7](#tr7-deterministic) | Deterministic |
| [TR8](#tr8-independent) | Independent |
| [TR9](#tr9-respect-the-layers) | Respect the layers |
| [TR10](#tr10-one-behaviour-per-test) | One behaviour per test |
| [TR11](#tr11-code-as-a-black-box) | Code as a black box |
| [TR12](#tr12-fast) | Fast |
| [TR13](#tr13-cover-the-sad-paths) | Cover the sad paths |
| [TR14](#tr14-do-not-test-trivial-code) | Do not test trivial code |
| [TR15](#tr15-test-code-is-production-code) | Test code is production code |

## TR1. Test behaviour, not implementation

Assert what a user, a caller, or another device can see. Do not assert how the code gets there.

**Why:** a change to a look or an internal step is usually intended. A test that pins it fails for no bug.

**Check:** the test name states an outcome. It still passes if you rewrite the code in another way with the same result.

```ts
// Bad: pins a look and an internal call.
expect(saveButton).toHaveClass('btn--primary');
expect(pushSpy).toHaveBeenCalledTimes(1);

// Good: the result that matters.
await expect(b.page.getByRole('link', { name: /^Groceries, £\s48\.00, / })).toBeVisible();
```

## TR2. Check one source of truth, not a pinned value

For looks and wording, test that every user takes its value from the one shared source. Do not test the value itself.

**Why:** when the source changes, every user follows and no test breaks. A copy that drifts from the source still fails.

**Check:** no test asserts a colour, size, spacing, or font value. The consistency checks compare users with the source.

| Source | Check that guards it |
|---|---|
| Colour tokens in light and dark | `apps/web/test/style/theme-tokens.test.ts` |
| Colours outside the tokens, `var()` names | `pnpm style:check` |
| Shared parts (`docs/design/parts.json`) | `apps/web/test/style/parts.test.ts` |
| Text on screen (`apps/web/src/i18n`) | Query by the i18n string, not a copy of it |
| Screens against boards | e2e spec 49, limits in `docs/design/drift.json` |

```ts
// Bad: breaks when the brand colour changes on purpose.
await expect(button).toHaveCSS('background-color', 'rgb(30, 58, 138)');

// Good: no colour outside the tokens, and both themes set every token.
expect(missing, 'add a dark value, or list the token under sameInBothThemes').toEqual([]);
```

## TR3. No weak tests

A test must fail when its behaviour breaks. Never add a test only to raise coverage or to make CI pass.

**Why:** a weak test gives false trust and costs time on every run.

**Check:** break the code under test on purpose. The test fails with a clear message. Mutation testing (developer guide, section 10.4) finds the rest.

```ts
// Bad: passes for almost any result.
expect(computeShares(10000, split, context)).toBeDefined();
expect(() => fold(events)).not.toThrow();

// Good: states the result.
expect(amounts(computeShares(10000, equalSplit(ABC), context))).toEqual([3334, 3333, 3333]);
```

## TR4. A refactor does not break a test

Rename, move, or split code, and the tests still pass. Only a change of behaviour may fail a test.

**Why:** a brittle suite makes every clean-up expensive, and people stop trusting red runs.

**Check:** no test reads a private field or a CSS class name. No test mocks a module of the same package. No test checks the order of internal calls.

```ts
// Bad: tied to a file path inside the same package.
vi.mock('../src/features/expenses/save-draft');

// Good: fake only the edge (network, clock, device API).
vi.mock('@simplewebauthn/browser', () => ({ startAuthentication: vi.fn() }));
```

## TR5. Arrange, Act, Assert

Each test has three parts in this order: set up, do one thing, check the result. Split them with a blank line.

**Why:** a reader finds the action and the expectation at once.

**Check:** no assertion before the act, unless it checks the arrange. No second act after the assert.

```ts
it('gives the remainder to the first member in ID order', () => {
  const split = equalSplit(['C', 'A', 'B']);

  const shares = computeShares(10000, split, context);

  expect(amounts(shares)).toEqual([3334, 3333, 3333]);
});
```

## TR6. DAMP, not DRY

Descriptive And Meaningful Phrases. A test reads on its own, top to bottom. Repeat a value when that makes the test clear.

**Why:** a reader should not open three helpers to learn what a test does.

**Check:** the values that decide the result are visible in the test. Helpers build data or hide noise, but never hide the act or the assert.

```ts
// Bad: the amount and the payer are hidden in a shared setup.
const expense = standardExpense();

// Good: the numbers the assert depends on are in the test.
const expense = expenseOf({ total: 6000, paidBy: { Ana: 4000, Ben: 2000 } });
```

## TR7. Deterministic

The same code gives the same result on every run, on every machine, at any time of day.

**Why:** a flaky test is a bug in the test or the code (developer guide, section 10.5).

**Check:** no real clock, no `Math.random`, no sleep, no real network. Fix the time with `vi.setSystemTime`, or with `frozenClock` in e2e. fast-check prints its seed, so a failure replays.

```ts
// Bad: different on the 1st of the month, and near midnight.
const today = new Date().toISOString().slice(0, 10);
await page.waitForTimeout(2000);

// Good: a fixed day, and a wait on a visible state.
vi.setSystemTime(new Date('2026-12-15T18:30:00Z'));
await expect(page.getByRole('status', { name: 'Sync status' })).toHaveText('Synced');
```

## TR8. Independent

Each test passes alone, in any order, and in parallel with the others.

**Why:** tests that share state fail in ways that point at the wrong place.

**Check:** run one test with `-t`, and run the file with `--sequence.shuffle`. No state survives between tests. e2e specs share one database, so each makes its own group.

```ts
// Bad: depends on the test above it.
it('edits the expense added above', ...);

// Good: each test makes what it needs.
it('edits an expense', async () => {
  const group = await createGroup();
  ...
});
```

## TR9. Respect the layers

Test each layer through its own boundary. Fake only the layer below.

**Why:** a test that crosses layers is slow and breaks for reasons that are not its own.

| Layer | Test with | Do not |
|---|---|---|
| `packages/core` | Plain inputs and outputs, and fast-check properties | Use a clock, I/O, or React |
| `packages/schema` | Parse and fold real events | Depend on the API |
| `apps/api` | HTTP requests to the app, PGlite database | Mock Drizzle or the routes |
| `apps/web` | Screens through the DOM, faked network edge | Start the real API |
| `tests/e2e` | Real app, real API, two browser phones | Call internal functions |

**Check:** imports in a test come from the package entry or the module under test. `pnpm depcruise` and `tools/ci/test/layering.test.ts` must pass.

## TR10. One behaviour per test

A test checks one behaviour. Several asserts are fine when they describe that one behaviour.

**Why:** the name of a failing test then says what broke.

**Check:** the name has no "and" that joins two outcomes. Use `it.each` for one rule over many inputs.

```ts
// Bad
it('saves an expense and updates balances and shows the activity row', ...);

// Good
it('saves an expense', ...);
it('moves the payer balance up by the amount others owe', ...);
```

## TR11. Code as a black box

Use the public way in: the exported function, the HTTP route, or the screen. Find elements the way a user does.

**Why:** the inside can change freely, and the test also checks the way in.

**Check:** web and e2e tests use `getByRole`, `getByLabelText`, or `getByText`. Use a test ID only when nothing visible names the element.

```ts
// Bad
container.querySelector('.expense-row__amount');

// Good
screen.getByRole('link', { name: /^Groceries, / });
```

## TR12. Fast

A unit test runs in milliseconds. Keep slow checks where they belong.

**Why:** slow tests are run less often, and CI time is shared.

**Check:** no real wait in a unit test; use fake timers. Prove a rule with a unit test, and keep e2e for flows across devices. Mutation testing and Lighthouse run at release.

```ts
// Bad: waits for the real backoff.
await new Promise((r) => setTimeout(r, 5000));

// Good
vi.useFakeTimers();
await vi.advanceTimersByTimeAsync(5000);
```

## TR13. Cover the sad paths

Test what happens when things go wrong, not only the happy path.

**Why:** most real bugs live in errors, limits, and odd input.

**Check:** each feature has tests for bad input, server refusals, offline, and the edges of each limit. The table lists the usual ones.

| Feature | Sad paths to cover |
|---|---|
| Money | Zero, negative, one minor unit, largest safe amount, remainders |
| Sync | Offline, lost response, conflict, held after a new link |
| API | 400 on bad input, 401, 404, 413, quota and busy refusals |
| Import | Wrong file, wrong encoding, empty file, unknown columns |
| Receipt scan | Total mismatch, failed job, no text found |

```ts
it('rejects a zero total with EXPENSE_ZERO', () => {
  const split = equalSplit(['A', 'B', 'C']);

  const code = codeOf(() => computeShares(0, split, context));

  expect(code).toBe('EXPENSE_ZERO');
});
```

## TR14. Do not test trivial code

Skip code with no logic of its own: constants, type-only modules, plain re-exports, and library behaviour.

**Why:** these tests never fail for a real bug, but they break on every change.

**Check:** the test would still pass if the code under test were copied into the test.

```ts
// Bad: tests a constant and React itself.
expect(DEFAULT_CURRENCY).toBe('GBP');
expect(render(<Button>Save</Button>).getByText('Save')).toBeTruthy();
```

## TR15. Test code is production code

Tests get the same care as the app: clear names, types, lint, and review.

**Why:** a test that nobody can read is not fixed. It gets deleted or skipped.

**Check:** `pnpm lint` and `pnpm typecheck` pass on test files. No `skip`, `only`, or `any`. No dead helpers (`pnpm knip`). A failure message says what to fix.

```ts
expect(fresh, 'use the shared part (docs/design/components.md)').toEqual([]);
```

## Checklist

Use this list to review a test file. Each line is one rule. The search finds likely breaks, and each hit needs a look.

| ID | Ask | Search with `git grep -nE` |
|---|---|---|
| TR1 | Does the name state an outcome a user or caller sees? | `toHaveBeenCalledTimes\|toHaveClass` |
| TR2 | Does any test pin a colour, size, or copied text? | `toHaveCSS\|rgb\(\|#[0-9a-fA-F]{6}` |
| TR3 | Would the test fail if the code broke? | `toBeDefined\(\)\|toBeTruthy\(\)\|not\.toThrow\(\)` |
| TR4 | Does the test reach inside its own package? | `vi\.mock\('\.\.?/` |
| TR5 | Are arrange, act, and assert in order? | Read the test |
| TR6 | Are the values that decide the result in the test? | Read the test |
| TR7 | Any real clock, random, or sleep? | `new Date\(\)\|Date\.now\|Math\.random\|waitForTimeout` |
| TR8 | Does it pass alone and shuffled? | `pnpm vitest run --sequence.shuffle` |
| TR9 | Does it import past the layer it tests? | `pnpm depcruise` |
| TR10 | Does the name join two outcomes with "and"? | Read the test names |
| TR11 | Does it find elements by class or DOM shape? | `querySelector\|\.locator\('\.` |
| TR12 | Does a unit test wait on real time? | `setTimeout\(` |
| TR13 | Are bad input, refusal, and offline covered? | Read the feature's tests |
| TR14 | Does it test a constant or a library? | Read the test |
| TR15 | Does it pass lint and types with no skip or `any`? | `pnpm lint`, `pnpm typecheck` |

Some hits are fine. A guard that reads the stylesheet must name colours, and spec 49 reads computed styles to compare boards. Leave a short comment that says why.
