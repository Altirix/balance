import { ownEntry } from '../../src/lookup';
import type { InvariantId, InvariantViolation } from '../../src/projection/errors';
import {
  categoryParentProblem,
  expenseMemberIds,
  splitMemberIds,
  validateExpenseInvariants,
  validateMemberPeriods,
} from '../../src/projection/invariants';
import type { ProjectionState } from '../../src/projection/state';
import { capViolations, liveRefunds } from '../../src/refund/rules';
import { tallyRefunds } from '../../src/refund/tally';

// Whole-state checks the tests run after every fold. The fold checks each event on its own; these
// read the whole state again, so a fold bug shows as a broken invariant.

const total = (values: readonly number[]): bigint => values.reduce((sum, v) => sum + BigInt(v), 0n);

/**
 * The invariants of a whole state: those of each record, I17 (base balances of live expenses sum
 * to 0; a settlement moves the same amount both ways), I22 (one budget per scope, amount above
 * 0), I27 and I29.
 */
export function validateStateInvariants(state: ProjectionState): InvariantViolation[] {
  const baseCurrency = state.group?.data.base_currency;
  const options = baseCurrency === undefined ? {} : { baseCurrency };
  const out: InvariantViolation[] = [];
  const add = (invariant: InvariantId, message: string) => out.push({ invariant, message });
  const missing = (ids: readonly string[]) =>
    ids.filter((id) => ownEntry(state.members, id) === undefined);
  for (const member of Object.values(state.members)) {
    out.push(...validateMemberPeriods(member.data.periods));
  }
  let balanceSum = 0n;
  for (const { id, data, deleted } of Object.values(state.expenses)) {
    out.push(...validateExpenseInvariants(data, options));
    for (const m of missing(expenseMemberIds(data)))
      add('I06', `expense ${id} names unknown member ${m}`);
    if (deleted) continue;
    balanceSum += total(data.payers.map((p) => p.base_amount));
    balanceSum -= total(data.shares.map((p) => p.base_amount));
  }
  for (const { id, data } of Object.values(state.settlements)) {
    const { from_member_id: from, to_member_id: to } = data;
    if (data.amount <= 0 || from === to) add('I08', `settlement ${id} amount or members`);
    for (const m of missing([from, to])) add('I06', `settlement ${id} names unknown ${m}`);
  }
  for (const { id, data } of Object.values(state.presets)) {
    for (const m of missing(splitMemberIds(data.split)))
      add('I06', `preset ${id} names unknown member ${m}`);
  }
  out.push(...budgetAndCategoryViolations(state));
  out.push(...stateRefundViolations(state));
  if (balanceSum !== 0n) add('I17', `balances sum to ${balanceSum}`);
  return out;
}

function budgetAndCategoryViolations(state: ProjectionState): InvariantViolation[] {
  const out: InvariantViolation[] = [];
  const scopes = new Set<string | null>();
  for (const { id, data } of Object.values(state.budgets)) {
    if (scopes.has(data.category_id))
      out.push({ invariant: 'I22', message: `budget ${id} shares its scope` });
    scopes.add(data.category_id);
    if (!Number.isSafeInteger(data.amount) || data.amount <= 0) {
      out.push({ invariant: 'I22', message: `budget ${id} amount is not above 0` });
    }
  }
  for (const { id, data } of Object.values(state.categories)) {
    const problem = categoryParentProblem(state, id, data.parent_id);
    if (problem !== null)
      out.push({ invariant: 'I27', message: `category ${id} parent: ${problem}` });
  }
  return out;
}

/**
 * I29 on a whole state: the index holds only refunds that name the original, and an expense
 * with live refunds is not a refund, is above 0, and keeps the caps. Whether the original is live
 * is a rule of the events (`refundLinkViolations`), since an import rollback may delete it.
 */
export function stateRefundViolations(state: ProjectionState): InvariantViolation[] {
  const out: InvariantViolation[] = [];
  for (const [originalId, ids] of Object.entries(state.refunds)) {
    if (ids.some((id) => ownEntry(state.expenses, id)?.data.refund_of !== originalId)) {
      out.push({ invariant: 'I29', message: `the refund index of ${originalId} is wrong` });
      continue;
    }
    const refunds = liveRefunds(state, originalId);
    if (refunds.length === 0) continue;
    const original = ownEntry(state.expenses, originalId);
    if (
      original === undefined ||
      original.data.refund_of !== undefined ||
      original.data.amount <= 0
    ) {
      out.push({ invariant: 'I29', message: `live refunds of ${originalId} name no expense` });
      continue;
    }
    out.push(...capViolations(original, tallyRefunds(refunds)));
  }
  return out;
}
