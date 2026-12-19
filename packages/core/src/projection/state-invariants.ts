import { ownEntry } from '../lookup';
import { categoryParentProblem } from './category-rules';
import type { InvariantViolation } from './errors';
import {
  expenseMemberIds,
  splitMemberIds,
  validateExpenseInvariants,
  validateMemberPeriods,
} from './invariants';
import type { ProjectionState } from './state';
import { stateRefundViolations } from '../refund/rules';

function missingMembers(state: ProjectionState, ids: readonly string[]): string[] {
  return ids.filter((id) => ownEntry(state.members, id) === undefined);
}

/** Running balance of each member in base minor units. */
type Balances = Map<string, bigint>;

function addBalance(balances: Balances, id: string, delta: number): void {
  balances.set(id, (balances.get(id) ?? 0n) + BigInt(delta));
}

function expenseViolations(
  state: ProjectionState,
  options: { baseCurrency?: string },
  balances: Balances,
): InvariantViolation[] {
  const out: InvariantViolation[] = [];
  for (const expense of Object.values(state.expenses)) {
    out.push(...validateExpenseInvariants(expense.data, options));
    for (const id of missingMembers(state, expenseMemberIds(expense.data))) {
      out.push({ invariant: 'I06', message: `expense ${expense.id} names unknown member ${id}` });
    }
    if (expense.deleted) continue;
    for (const p of expense.data.payers) addBalance(balances, p.member_id, p.base_amount);
    for (const s of expense.data.shares) addBalance(balances, s.member_id, -s.base_amount);
  }
  return out;
}

function settlementViolations(state: ProjectionState, balances: Balances): InvariantViolation[] {
  const out: InvariantViolation[] = [];
  for (const settlement of Object.values(state.settlements)) {
    const { from_member_id: from, to_member_id: to, amount, base_amount } = settlement.data;
    if (amount <= 0 || from === to) {
      out.push({ invariant: 'I08', message: `settlement ${settlement.id} amount or members` });
    }
    for (const id of missingMembers(state, [from, to])) {
      out.push({ invariant: 'I06', message: `settlement ${settlement.id} names unknown ${id}` });
    }
    if (settlement.deleted) continue;
    addBalance(balances, from, base_amount);
    addBalance(balances, to, -base_amount);
  }
  return out;
}

function presetViolations(state: ProjectionState): InvariantViolation[] {
  const out: InvariantViolation[] = [];
  for (const preset of Object.values(state.presets)) {
    for (const id of missingMembers(state, splitMemberIds(preset.data.split))) {
      out.push({ invariant: 'I06', message: `preset ${preset.id} names unknown member ${id}` });
    }
  }
  return out;
}

function budgetViolations(state: ProjectionState): InvariantViolation[] {
  const out: InvariantViolation[] = [];
  const scopes = new Set<string | null>();
  for (const budget of Object.values(state.budgets)) {
    if (scopes.has(budget.data.category_id)) {
      out.push({ invariant: 'I22', message: `budget ${budget.id} shares its scope` });
    }
    scopes.add(budget.data.category_id);
    if (!Number.isSafeInteger(budget.data.amount) || budget.data.amount <= 0) {
      out.push({ invariant: 'I22', message: `budget ${budget.id} amount is not above 0` });
    }
  }
  return out;
}

function categoryViolations(state: ProjectionState): InvariantViolation[] {
  const out: InvariantViolation[] = [];
  for (const category of Object.values(state.categories)) {
    const problem = categoryParentProblem(state, category.id, category.data.parent_id);
    if (problem !== null) {
      out.push({ invariant: 'I27', message: `category ${category.id} parent: ${problem}` });
    }
  }
  return out;
}

/**
 * Checks the core invariants on a whole state: I04 to I08, I10 to I12, I14, I15 for each record,
 * I17 (balances in the base currency sum to 0 over live expenses and settlements), I22 (one
 * budget for each scope, with a positive amount), I27 (one level of sub-categories), and I29
 * (refund links and caps).
 * Returns the violations; an empty list means valid.
 */
export function validateStateInvariants(state: ProjectionState): InvariantViolation[] {
  const baseCurrency = state.group?.data.base_currency;
  const options = baseCurrency === undefined ? {} : { baseCurrency };
  const balances: Balances = new Map();
  const out: InvariantViolation[] = [];
  for (const member of Object.values(state.members)) {
    out.push(...validateMemberPeriods(member.data.periods));
  }
  out.push(
    ...expenseViolations(state, options, balances),
    ...settlementViolations(state, balances),
    ...presetViolations(state),
    ...budgetViolations(state),
    ...categoryViolations(state),
    ...stateRefundViolations(state),
  );
  const sum = [...balances.values()].reduce((a, b) => a + b, 0n);
  if (sum !== 0n) out.push({ invariant: 'I17', message: `balances sum to ${sum}` });
  return out;
}
