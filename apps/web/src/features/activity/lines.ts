import type {
  BudgetRecord,
  CategoryRecord,
  EntityRecord,
  ExpenseRecord,
  MemberRecord,
  ProjectionState,
  SettlementRecord,
} from '@balance/core';
import type { EntityType } from '@balance/schema';
import { categoryDisplay } from '../expenses/view';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { formatAmount, formatWithBase } from '../currency/format';
import { memberName } from '../expenses/members';
import { taxDiffLines, withoutTaxData } from './tax-lines';
import { iconText } from '../categories/visual';

const a = t.activity;

/** What the line builders need to turn IDs and dates into words. */
export interface LineContext {
  state: ProjectionState;
  /** Today in the group time zone, `YYYY-MM-DD`. */
  today: string;
  /** This device's member: their entries say "You". */
  meId?: string | undefined;
  /** Called for each field change a diff line names, in line order (the row preview). */
  onChange?: ((change: FieldChange) => void) | undefined;
}

/** One changed field: label, old value and new value, as the diff line shows them. */
export interface FieldChange {
  label: string;
  from: string;
  to: string;
}

type Data = Record<string, unknown>;

const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
export const date = (ctx: LineContext, iso: string) => formatShortDate(iso, ctx.today);
const who = (ctx: LineContext, id: string) => memberName(ctx.state, id);
function change(ctx: LineContext, label: string, from: string, to: string): string {
  ctx.onChange?.({ label, from, to });
  return a.diff.change(label, from, to);
}

export function categoryName(ctx: LineContext, id: string): string {
  const c = categoryDisplay(ctx.state, id);
  const icon = iconText(c.icon);
  return icon === '' ? c.label : `${icon} ${c.label}`;
}

/** Name of a custom category state, with its parent when it is a sub-category (D37). */
export function categoryStateLabel(
  ctx: LineContext,
  data: { readonly name: string; readonly parent_id?: string | undefined },
): string {
  if (data.parent_id === undefined) return data.name;
  return t.categories.path(categoryDisplay(ctx.state, data.parent_id).label, data.name);
}

/** The group currency, or the currency of the record when the group record is missing. */
function baseCurrencyOf(ctx: LineContext, fallback: string): string {
  return ctx.state.group?.data.base_currency ?? fallback;
}

/** "€40.00 (£34.45)" for an expense; just the amount for the group currency. */
function expenseAmountText(ctx: LineContext, e: ExpenseRecord['data']): string {
  return formatWithBase(e.amount, e.currency, e.base_amount, baseCurrencyOf(ctx, e.currency));
}

function payersText(ctx: LineContext, e: ExpenseRecord['data']): string {
  if (e.payers.length === 1) return who(ctx, e.payers[0]?.member_id ?? '');
  return e.payers
    .map((p) => `${who(ctx, p.member_id)} ${formatAmount(p.amount, e.currency)}`)
    .join(', ');
}

export function periodsText(ctx: LineContext, periods: MemberRecord['data']['periods']): string {
  return periods
    .map((p) =>
      a.facts.periodsRange(
        date(ctx, p.join_date),
        p.leave_date === null ? a.facts.open : date(ctx, p.leave_date),
      ),
    )
    .join(', ');
}

const LOG_ENTITY_TYPES: ReadonlySet<string> = new Set([
  'group',
  'member',
  'expense',
  'settlement',
  'preset',
  'recurring',
  'category',
  'attachment',
  'budget',
]);

/** Entity type of an event for the feed. A batch has no record to show, so it gives null. */
export function entityTypeOf(event: { entity_type: string }): EntityType | null {
  return LOG_ENTITY_TYPES.has(event.entity_type) ? (event.entity_type as EntityType) : null;
}

/** Entity type that holds `id` in the state, or null. */
export function entityTypeIn(state: ProjectionState, id: string): EntityType | null {
  if (state.group?.id === id) return 'group';
  if (state.members[id] !== undefined) return 'member';
  if (state.expenses[id] !== undefined) return 'expense';
  if (state.settlements[id] !== undefined) return 'settlement';
  if (state.presets[id] !== undefined) return 'preset';
  if (state.recurring[id] !== undefined) return 'recurring';
  if (state.categories[id] !== undefined) return 'category';
  if (state.attachments[id] !== undefined) return 'attachment';
  if (state.budgets[id] !== undefined) return 'budget';
  return null;
}

/** Short name of an entity, for a sentence. Empty when the record has none. */
export function entityLabel(type: EntityType, record: EntityRecord, ctx: LineContext): string {
  switch (type) {
    case 'expense':
      return (record as ExpenseRecord).data.title;
    case 'settlement': {
      const s = (record as SettlementRecord).data;
      return a.facts.pair(who(ctx, s.from_member_id), who(ctx, s.to_member_id));
    }
    case 'category':
      return categoryStateLabel(ctx, (record as CategoryRecord).data);
    case 'member':
    case 'preset':
    case 'group':
      return ((record as { data: { name?: string } }).data.name ?? '').toString();
    case 'recurring':
      return (record as { data: { title: string } }).data.title;
    case 'attachment':
      return (record as { data: { mime: string } }).data.mime;
    case 'budget': {
      const scope = (record as BudgetRecord).data.category_id;
      return scope === null ? t.budget.groupName : categoryDisplay(ctx.state, scope).label;
    }
    default:
      return '';
  }
}

/** Monthly budget amount, in the group currency. */
function budgetAmountText(ctx: LineContext, record: BudgetRecord): string {
  return formatAmount(record.data.amount, ctx.state.group?.data.base_currency ?? '');
}

function settlementAmountText(ctx: LineContext, s: SettlementRecord['data']): string {
  return formatWithBase(s.amount, s.currency, s.base_amount, baseCurrencyOf(ctx, s.currency));
}

export function amountOf(type: EntityType, record: EntityRecord, ctx: LineContext): string {
  if (type === 'expense') {
    return expenseAmountText(ctx, (record as ExpenseRecord).data);
  }
  if (type === 'settlement') {
    return settlementAmountText(ctx, (record as SettlementRecord).data);
  }
  return '';
}

/** Key facts of a new entity: what a "created" entry shows. */
export function createdLines(type: EntityType, record: EntityRecord, ctx: LineContext): string[] {
  switch (type) {
    case 'expense': {
      const e = (record as ExpenseRecord).data;
      return [
        a.facts.newExpense(expenseAmountText(ctx, e)),
        a.facts.paidBy(payersText(ctx, e)),
        a.facts.date(date(ctx, e.expense_date)),
        a.facts.split(t.expenses.methods[e.split.method]),
      ];
    }
    case 'settlement': {
      const s = (record as SettlementRecord).data;
      return [
        a.facts.transfer(
          who(ctx, s.from_member_id),
          who(ctx, s.to_member_id),
          settlementAmountText(ctx, s),
        ),
        a.facts.date(date(ctx, s.settled_date)),
      ];
    }
    case 'member': {
      const first = (record as MemberRecord).data.periods[0];
      return first === undefined ? [] : [a.facts.activeFrom(date(ctx, first.join_date))];
    }
    case 'attachment':
      return [a.facts.file((record as { data: { mime: string } }).data.mime)];
    case 'budget':
      return [t.budget.activity.amount(budgetAmountText(ctx, record as BudgetRecord))];
    default:
      return genericFacts(record, ctx);
  }
}

/** Full content of one version, for the deleted view and for a conflict version. */
export function factLines(type: EntityType, record: EntityRecord, ctx: LineContext): string[] {
  switch (type) {
    case 'expense': {
      const e = (record as ExpenseRecord).data;
      return [
        `${a.diff.labels.title} ${e.title}`,
        `${a.diff.labels.amount} ${expenseAmountText(ctx, e)}`,
        a.facts.paidBy(payersText(ctx, e)),
        a.facts.date(date(ctx, e.expense_date)),
        a.facts.split(t.expenses.methods[e.split.method]),
      ];
    }
    case 'member': {
      const m = (record as MemberRecord).data;
      return [
        `${a.diff.labels.name} ${m.name}`,
        `${a.diff.labels.periods} ${periodsText(ctx, m.periods)}`,
      ];
    }
    default:
      return createdLines(type, record, ctx);
  }
}

/** Lines of a delete: what was removed. */
export function removedLines(type: EntityType, record: EntityRecord, ctx: LineContext): string[] {
  const label = entityLabel(type, record, ctx);
  const head = a.facts.removed(label, amountOf(type, record, ctx)).trim();
  const rest = type === 'expense' ? createdLines(type, record, ctx).slice(1) : [];
  return [head, ...rest];
}

function genericFacts(record: EntityRecord, ctx: LineContext): string[] {
  const data = (record as unknown as { data: Data }).data;
  return Object.entries(data).flatMap(([key, value]) => {
    const text = showValue(key, value, data, ctx);
    return text === null ? [] : [`${fieldLabel(key)} ${text}`];
  });
}

const FIELD_LABELS: Record<string, string> = {
  title: a.diff.labels.title,
  name: a.diff.labels.name,
  amount: a.diff.labels.amount,
  base_amount: a.diff.labels.baseAmount,
  rate: a.diff.labels.rate,
  category_id: a.diff.labels.category,
  parent_id: a.diff.labels.parent,
  preset_id: a.diff.labels.preset,
  note: a.diff.labels.note,
  from_member_id: a.diff.labels.from,
  to_member_id: a.diff.labels.to,
  settled_date: a.diff.labels.date,
  expense_date: a.diff.labels.date,
  method: a.diff.labels.method,
  time_zone: a.diff.labels.timeZone,
};

export function fieldLabel(key: string): string {
  return FIELD_LABELS[key] ?? a.diff.labels.field(key);
}

/** Text of one plain field value, or null when it is a structure that a line cannot show. */
export function showValue(
  key: string,
  value: unknown,
  data: Data,
  ctx: LineContext,
): string | null {
  if (value === null || value === undefined || value === '') return a.facts.none;
  if (typeof value === 'boolean') return value ? t.activity.facts.open : a.facts.none;
  if (typeof value === 'number') {
    const currency = typeof data.currency === 'string' ? data.currency : null;
    // A base amount is always in the group currency, never in the currency of the record.
    if (key === 'base_amount' && currency !== null) {
      return formatAmount(value, baseCurrencyOf(ctx, currency));
    }
    return key.endsWith('amount') && currency !== null ? formatAmount(value, currency) : `${value}`;
  }
  if (typeof value !== 'string') return null;
  if (key.endsWith('member_id')) return who(ctx, value);
  if (key === 'category_id' || key === 'parent_id') return categoryName(ctx, value);
  if (key.endsWith('_date') && /^\d{4}-\d{2}-\d{2}$/.test(value)) return date(ctx, value);
  return value;
}

/** Field diff of two versions of the same kind of entity. Empty when nothing visible changed. */
function flatDiff(before: Data, after: Data, ctx: LineContext): string[] {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  const lines: string[] = [];
  let other = false;
  for (const key of keys) {
    if (same(before[key], after[key])) continue;
    const from = showValue(key, before[key], before, ctx);
    const to = showValue(key, after[key], after, ctx);
    if (from === null || to === null) other = true;
    else lines.push(change(ctx, fieldLabel(key), from, to));
  }
  if (other) lines.push(a.diff.other);
  return lines;
}

type ExpenseData = ExpenseRecord['data'];

function rateSourceName(source: string): string {
  const d = t.currency.diff;
  if (source === 'manual') return d.sourceManual;
  return source === 'provisional' ? d.sourceProvisional : d.sourceProvider;
}

/** Amount, base amount, rate and rate source. */
function moneyLines(b: ExpenseData, e: ExpenseData, ctx: LineContext): string[] {
  const out: string[] = [];
  const l = a.diff.labels;
  if (b.title !== e.title) out.push(change(ctx, l.title, b.title, e.title));
  const amountChanged = b.amount !== e.amount || b.currency !== e.currency;
  if (amountChanged) {
    out.push(
      change(ctx, l.amount, formatAmount(b.amount, b.currency), formatAmount(e.amount, e.currency)),
    );
  }
  // The base amount is in the group currency, not in the currency of the expense.
  const baseCurrency = baseCurrencyOf(ctx, e.currency);
  const sameCurrencyAsBase = b.currency === baseCurrency && e.currency === baseCurrency;
  if (b.base_amount !== e.base_amount && !(amountChanged && sameCurrencyAsBase)) {
    out.push(
      change(
        ctx,
        l.baseAmount,
        formatAmount(b.base_amount, baseCurrency),
        formatAmount(e.base_amount, baseCurrency),
      ),
    );
  }
  if (b.rate !== e.rate) out.push(change(ctx, l.rate, b.rate, e.rate));
  if (b.rate_source !== e.rate_source && e.currency !== baseCurrency) {
    out.push(
      change(
        ctx,
        t.currency.diff.rateSource,
        rateSourceName(b.rate_source),
        rateSourceName(e.rate_source),
      ),
    );
  }
  return out;
}

/** The split method, or what changed in its inputs (tax data on its own lines). */
function splitLines(b: ExpenseData, e: ExpenseData): string[] {
  const l = a.diff.labels;
  if (b.split.method !== e.split.method) {
    return [
      change(l.split, t.expenses.methods[b.split.method], t.expenses.methods[e.split.method]),
    ];
  }
  const taxLines = taxDiffLines(b, e);
  const inputsDiffer = !same(b.split.inputs, e.split.inputs);
  const otherDiffers = !same(withoutTaxData(b), withoutTaxData(e));
  const quiet =
    same(b.shares, e.shares) && (otherDiffers || (inputsDiffer && taxLines.length === 0));
  return quiet ? [a.diff.splitInputs, ...taxLines] : taxLines;
}

/** Each share that changed, was added, or was removed. */
function shareLines(b: ExpenseData, e: ExpenseData, ctx: LineContext): string[] {
  const ids = [...new Set([...b.shares, ...e.shares].map((s) => s.member_id))];
  return ids.flatMap((id) => {
    const was = b.shares.find((s) => s.member_id === id);
    const now = e.shares.find((s) => s.member_id === id);
    if (was?.amount === now?.amount) return [];
    if (was !== undefined && now !== undefined) {
      return [
        change(
          a.diff.shareLabel(who(ctx, id)),
          formatAmount(was.amount, b.currency),
          formatAmount(now.amount, e.currency),
        ),
      ];
    }
    if (now !== undefined) {
      return [a.diff.shareAdded(who(ctx, id), formatAmount(now.amount, e.currency))];
    }
    return [a.diff.shareRemoved(who(ctx, id))];
  });
}

function presetText(id: string | null): string {
  return id === null ? a.facts.none : a.diff.presetSet;
}

function expenseDiff(b: ExpenseData, e: ExpenseData, ctx: LineContext) {
  const out: string[] = [];
  const l = a.diff.labels;
  if (b.title !== e.title) out.push(change(l.title, b.title, e.title));
  out.push(...moneyLines(b, e, ctx));
  if (b.expense_date !== e.expense_date) {
    out.push(change(ctx, l.date, date(ctx, b.expense_date), date(ctx, e.expense_date)));
  }
  if (b.category_id !== e.category_id) {
    out.push(
      change(ctx, l.category, categoryName(ctx, b.category_id), categoryName(ctx, e.category_id)),
    );
  }
  const wasPayers = payersText(ctx, b);
  const nowPayers = payersText(ctx, e);
  if (wasPayers !== nowPayers) out.push(change(ctx, l.paidBy, wasPayers, nowPayers));
  if (b.split.method !== e.split.method) {
    out.push(
      change(ctx, l.split, t.expenses.methods[b.split.method], t.expenses.methods[e.split.method]),
    );
  } else {
    const taxLines = taxDiffLines(b, e);
    const inputsDiffer = !same(b.split.inputs, e.split.inputs);
    const otherDiffers = !same(withoutTaxData(b), withoutTaxData(e));
    if (same(b.shares, e.shares) && (otherDiffers || (inputsDiffer && taxLines.length === 0))) {
      out.push(a.diff.splitInputs);
    }
    out.push(...taxLines);
  }
  const ids = [...new Set([...b.shares, ...e.shares].map((s) => s.member_id))];
  for (const id of ids) {
    const was = b.shares.find((s) => s.member_id === id);
    const now = e.shares.find((s) => s.member_id === id);
    if (was?.amount === now?.amount) continue;
    if (was !== undefined && now !== undefined) {
      out.push(
        change(
          ctx,
          a.diff.shareLabel(who(ctx, id)),
          formatAmount(was.amount, b.currency),
          formatAmount(now.amount, e.currency),
        ),
      );
    } else if (now !== undefined) {
      out.push(a.diff.shareAdded(who(ctx, id), formatAmount(now.amount, e.currency)));
    } else {
      out.push(a.diff.shareRemoved(who(ctx, id)));
    }
  }
  if (!same(b.items, e.items)) out.push(a.diff.items);
  if (b.preset_id !== e.preset_id) {
    out.push(
      change(
        ctx,
        l.preset,
        b.preset_id === null ? a.facts.none : a.diff.presetSet,
        e.preset_id === null ? a.facts.none : a.diff.presetSet,
      ),
    );
  }
  if (b.note !== e.note)
    out.push(change(ctx, l.note, b.note ?? a.facts.none, e.note ?? a.facts.none));
  return out;
}

function stateOf(record: EntityRecord): string {
  const r = record as {
    deleted?: boolean;
    archived?: boolean;
    paused?: boolean;
    removed?: boolean;
    cleared?: boolean;
  };
  if (r.deleted === true || r.removed === true || r.cleared === true) return a.diff.stateDeleted;
  if (r.archived === true) return a.diff.stateArchived;
  if (r.paused === true) return a.diff.statePaused;
  return a.diff.stateActive;
}

/**
 * Field-level change between two versions of one entity. `before` is the previous version from
 * the entity history (core `revisionsOf`); undefined for a first version. Money uses the core
 * formatter. A change of state only (delete, restore, archive, pause) gives a status line.
 */
export function diffLines(
  type: EntityType,
  before: EntityRecord | undefined,
  after: EntityRecord,
  ctx: LineContext,
): string[] {
  if (before === undefined) return createdLines(type, after, ctx);
  let lines: string[];
  switch (type) {
    case 'expense':
      lines = expenseDiff((before as ExpenseRecord).data, (after as ExpenseRecord).data, ctx);
      break;
    case 'member': {
      const b = (before as MemberRecord).data;
      const e = (after as MemberRecord).data;
      lines = flatDiff({ name: b.name }, { name: e.name }, ctx);
      if (!same(b.periods, e.periods)) {
        lines.push(
          change(
            ctx,
            a.diff.labels.periods,
            periodsText(ctx, b.periods),
            periodsText(ctx, e.periods),
          ),
        );
      }
      if (!same(b.payment_handles, e.payment_handles)) lines.push(a.diff.handles);
      break;
    }
    case 'budget': {
      const was = budgetAmountText(ctx, before as BudgetRecord);
      const now = budgetAmountText(ctx, after as BudgetRecord);
      lines = was === now ? [] : [change(ctx, t.budget.activity.amountLabel, was, now)];
      break;
    }
    default:
      lines = flatDiff(
        (before as unknown as { data: Data }).data,
        (after as unknown as { data: Data }).data,
        ctx,
      );
  }
  const was = stateOf(before);
  const now = stateOf(after);
  if (was !== now) lines.push(a.diff.deletedState(was, now));
  return lines;
}
