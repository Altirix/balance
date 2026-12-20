import {
  compareMemberIds,
  isOpenReceipt,
  receiptAssignView,
  receiptAssigneeEntries,
  type ExpenseRecord,
  type ProjectionState,
  type ReceiptAssignView,
} from '@balance/core';
import {
  linePlaces,
  MAX_RECEIPT_ASSIGNEE_ENTRIES,
  type ItemAssignmentChange,
  type ItemId,
  MemberId,
  type ReceiptLinePosition,
  type Split,
} from '@balance/schema';
import { defaultParticipantIds, membersForSplit, memberName } from '../expenses/data';
import { newestFirst } from '../expenses/list';
import { joinNames } from '../../group/format';
import { memberTones } from '../../group/local';
import { t } from '../../i18n';

export type ItemInputs = Extract<Split, { method: 'item' }>['inputs'];

export type ReceiptSource =
  | { kind: 'missing' }
  | { kind: 'deleted'; title: string }
  | { kind: 'not_item'; title: string }
  | { kind: 'ready'; record: ExpenseRecord; inputs: ItemInputs };

/** Only a live expense with the item split is ready. */
export function readReceipt(state: ProjectionState, expenseId: string): ReceiptSource {
  const record = state.expenses[expenseId];
  if (record === undefined) return { kind: 'missing' };
  if (record.deleted) return { kind: 'deleted', title: record.data.title };
  if (record.data.split.method !== 'item') return { kind: 'not_item', title: record.data.title };
  return { kind: 'ready', record, inputs: record.data.split.inputs };
}

/** The fold's rule (`applyItemAssignments`) on the inputs only, so it never fails. */
export function applyRowsToInputs(
  inputs: ItemInputs,
  rows: readonly ItemAssignmentChange[],
): ItemInputs {
  if (rows.length === 0) return inputs;
  const items = inputs.items.map((line) => ({ ...line, assignees: [...line.assignees] }));
  const index = new Map(items.map((line, i) => [line.item_id, i]));
  for (const row of rows) {
    const at = index.get(row.item_id);
    if (at === undefined) continue;
    const line = items[at];
    if (line === undefined) continue;
    const found = line.assignees.findIndex((a) => a.member_id === row.member_id);
    if (row.weight === 0) {
      if (found >= 0) line.assignees.splice(found, 1);
    } else if (found >= 0) {
      const old = line.assignees[found];
      if (old !== undefined) line.assignees[found] = { ...old, weight: row.weight };
    } else {
      line.assignees.push({ member_id: row.member_id, weight: row.weight });
    }
  }
  return { ...inputs, items };
}

/**
 * M5 security review, U1: every device refuses a receipt over `MAX_RECEIPT_ASSIGNEE_ENTRIES`, so
 * such taps are never sent. Rows that add no entry pass, also on a receipt over it already.
 */
export function overReceiptLimit(
  inputs: ItemInputs,
  rows: readonly ItemAssignmentChange[],
): boolean {
  const after = receiptAssigneeEntries(applyRowsToInputs(inputs, rows));
  return after > MAX_RECEIPT_ASSIGNEE_ENTRIES && after > receiptAssigneeEntries(inputs);
}

/** The last row of each line and member that changes it: a tap and its undo cancel out. */
export function effectiveRows(
  inputs: ItemInputs,
  rows: readonly ItemAssignmentChange[],
): ItemAssignmentChange[] {
  const lines = new Map(inputs.items.map((l) => [l.item_id, l]));
  const last = new Map<string, ItemAssignmentChange>();
  for (const row of rows) last.set(`${row.item_id}/${row.member_id}`, row);
  return [...last.values()].filter((row) => {
    const line = lines.get(row.item_id);
    if (line === undefined) return false;
    const have = line.assignees.find((a) => a.member_id === row.member_id)?.weight ?? 0;
    return have !== row.weight;
  });
}

interface LineAssignee {
  memberId: string;
  name: string;
  weight: number;
}

export interface ReceiptLineView {
  id: ItemId;
  label: string;
  price: number;
  quantity: number | null;
  assignees: LineAssignee[];
  totalWeight: number;
  /** Already out of `price`. */
  coupon: number;
  taxCode: string | null;
  rate: string | null;
  /**
   * The price plus its tax when the tax is on top. Tax with no code has no exact part on a line:
   * it is shared by the members' subtotals (04 section 3.11).
   */
  gross: number;
  tax: number;
  position: ReceiptLinePosition | null;
  places: readonly ReceiptLinePosition[];
}

/** A line with no stored label is "Item 3". */
export function receiptLines(
  state: ProjectionState,
  record: ExpenseRecord,
  inputs: ItemInputs,
): ReceiptLineView[] {
  const labels = new Map(
    record.data.items.filter((i) => i.kind === 'item').map((i) => [i.id, i.label]),
  );
  const taxes = safeAssignView(inputs, [])?.lines ?? [];
  return inputs.items.map((line, index) => {
    const lineTax = taxes[index];
    const exact = lineTax !== undefined && lineTax.tax_exact;
    // Member ID order (G5), so every phone reads a line the same way whoever tapped first.
    const assignees = line.assignees
      .filter((a) => a.weight > 0)
      .sort((a, b) => compareMemberIds(a.member_id, b.member_id))
      .map((a) => ({
        memberId: a.member_id,
        name: memberName(state, a.member_id),
        weight: a.weight,
      }));
    const label = labels.get(line.item_id)?.trim();
    return {
      id: line.item_id,
      label: label === undefined || label === '' ? `Item ${index + 1}` : label,
      price: line.price,
      quantity: line.quantity ?? null,
      assignees,
      totalWeight: assignees.reduce((sum, a) => sum + a.weight, 0),
      coupon: line.coupon ?? 0,
      taxCode: line.tax_code ?? null,
      rate: exact ? lineTax.rate : null,
      gross: exact ? lineTax.gross : line.price,
      tax: exact ? lineTax.tax : 0,
      position: line.position ?? null,
      places: linePlaces(line),
    };
  });
}

/** "Ana and Ben", or "Ana 2 of 3 and Ben 1 of 3": never colour alone. */
export function whoText(line: ReceiptLineView): string {
  if (line.assignees.length === 0) return t.receipt.assign.whoNone;
  const even = line.assignees.every((a) => a.weight === line.assignees[0]?.weight);
  const parts = line.assignees.map((a) =>
    even ? a.name : t.receipt.detail.memberWeight(a.name, a.weight, line.totalWeight),
  );
  return joinNames(parts);
}

export interface AssignMember {
  id: string;
  name: string;
}

/** Active on the expense date, and anyone already on a line, as in the split editor. */
function assignMembers(
  state: ProjectionState,
  record: ExpenseRecord,
  inputs: ItemInputs,
): AssignMember[] {
  const onLines = inputs.items.flatMap((l) => l.assignees.map((a) => a.member_id));
  const list = membersForSplit(state, record.data.expense_date, onLines);
  const known = new Set(list.map((m) => m.id));
  const extra = onLines
    .filter((id, i) => onLines.indexOf(id) === i && !known.has(id))
    .map((id) => ({ id, name: memberName(state, id) }));
  return [...list, ...extra].sort((a, b) => compareMemberIds(a.id, b.id));
}

function everyoneIds(state: ProjectionState, record: ExpenseRecord): MemberId[] {
  const ids = defaultParticipantIds(state, record.data.expense_date);
  if (ids.length === 0) return record.data.payers.map((p) => p.member_id);
  return ids.map((id) => MemberId.parse(id));
}

export type ReceiptStatus =
  | { kind: 'open'; unassigned: number }
  | { kind: 'open_subtotal' }
  | { kind: 'open_problem' }
  | { kind: 'counted' };

export function receiptStatus(view: ReceiptAssignView): ReceiptStatus {
  if (view.assignmentIssue === 'ITEM_SUBTOTAL_NEGATIVE') return { kind: 'open_subtotal' };
  if (view.assignmentIssue !== null) return { kind: 'open', unassigned: view.unassigned.length };
  if (view.counts) return { kind: 'counted' };
  return { kind: 'open_problem' };
}

/** None once every line is counted (the bar says all are assigned). */
export function statusText(status: ReceiptStatus): string | null {
  const s = t.receipt.assign;
  switch (status.kind) {
    case 'open':
      return s.open(status.unassigned);
    case 'open_subtotal':
      return s.openSubtotal;
    case 'open_problem':
      return s.openProblem;
    case 'counted':
      return null;
  }
}

/** Null when the inputs are malformed. */
export function safeAssignView(
  inputs: ItemInputs,
  memberIds: readonly string[],
): ReceiptAssignView | null {
  try {
    return receiptAssignView(
      inputs,
      memberIds.map((id) => MemberId.parse(id)),
    );
  } catch {
    return null;
  }
}

export interface AssignScreenData {
  members: AssignMember[];
  view: ReceiptAssignView;
  lines: ReceiptLineView[];
  status: ReceiptStatus;
  /** Members of "Split the rest among everyone". */
  everyone: MemberId[];
  tones: Map<string, number>;
}

/** Null when core cannot read the lines. */
export function assignScreenData(
  state: ProjectionState,
  record: ExpenseRecord,
  inputs: ItemInputs,
): AssignScreenData | null {
  const members = assignMembers(state, record, inputs);
  const view = safeAssignView(
    inputs,
    members.map((m) => m.id),
  );
  if (view === null) return null;
  return {
    members,
    view,
    lines: receiptLines(state, record, inputs),
    status: receiptStatus(view),
    everyone: everyoneIds(state, record),
    tones: memberTones(state),
  };
}

export function receiptSummaryData(
  state: ProjectionState,
  record: ExpenseRecord,
  inputs: ItemInputs,
): {
  lines: ReceiptLineView[];
  view: ReceiptAssignView | null;
  status: ReceiptStatus | null;
  tones: Map<string, number>;
} {
  const memberIds = [...new Set(record.data.shares.map((s) => s.member_id))];
  const view = safeAssignView(inputs, memberIds);
  return {
    lines: receiptLines(state, record, inputs),
    view,
    status: view === null ? null : receiptStatus(view),
    tones: memberTones(state),
  };
}

export function openReceiptIds(state: ProjectionState): string[] {
  return Object.values(state.expenses)
    .filter((e) => !e.deleted && isOpenReceipt(e.data.split))
    .sort(newestFirst)
    .map((e) => e.id);
}
