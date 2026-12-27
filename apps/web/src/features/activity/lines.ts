import {
  getRecord,
  type EntityRecord,
  type ExpenseRecord,
  type MemberRecord,
  type ProjectionState,
  type RecordByType,
  isRecord,
  sameJson,
} from '@balance/core';
import { ENTITY_TYPES, EntityType } from '@balance/schema';
import { categoryDisplay, categoryLead, membersLead } from '../expenses/list';
import type { FieldLead } from '../../components/field-lead';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { formatAmount, formatWithBase } from '../../components/money';
import { memberName } from '../expenses/data';

const a = t.activity;
const d = a.diff;
const l = d.labels;
const none = t.common.none;

/** What the line builders need to turn IDs and dates into words. */
export interface LineContext {
  state: ProjectionState;
  /** Today in the group time zone. */
  today: string;
  /** This device's member: their entries say "You". */
  meId?: string | undefined;
}

interface FieldChange {
  label: string;
  from: string;
  to: string;
}

/** A line of a diff: a field change, or a sentence such as "Receipt items changed". */
export type DiffLine = string | FieldChange;

/** A row of the wide window's change card (board DesktopActivity). */
export type PanelRow =
  { label: string; value: string; lead?: FieldLead } | FieldChange | { text: string };

export const panelRowOf = (line: DiffLine): PanelRow =>
  typeof line === 'string' ? { text: line } : line;

export const lineText = (line: DiffLine): string =>
  typeof line === 'string' ? line : d.change(line.label, line.from, line.to);

type Data = Record<string, unknown>;
type ExpenseData = ExpenseRecord['data'];
type ItemInputs = Extract<ExpenseData['split'], { method: 'item' }>['inputs'];
type ItemLine = ItemInputs['items'][number];
type TaxGroup = NonNullable<ItemInputs['tax_groups']>[number];

export const date = (ctx: LineContext, iso: string) => formatShortDate(iso, ctx.today);
const who = (ctx: LineContext, id: string) => memberName(ctx.state, id);
const baseCurrencyOf = (ctx: LineContext, fallback: string): string =>
  ctx.state.group?.data.base_currency ?? fallback;
const groupMoney = (ctx: LineContext, amount: number) =>
  formatAmount(amount, ctx.state.group?.data.base_currency ?? '');

/** Line art only (gap 96): a line of text names the category without an icon. */
export const categoryName = (ctx: LineContext, id: string) => categoryDisplay(ctx.state, id).label;

export const expenseTitle = (ctx: LineContext, id: string) =>
  ctx.state.expenses[id]?.data.title ?? t.common.anItem;

/** Name of a custom category state, with its parent for a sub-category (D37). */
export function categoryStateLabel(
  ctx: LineContext,
  data: { readonly name: string; readonly parent_id?: string | undefined },
): string {
  if (data.parent_id === undefined) return data.name;
  return t.categories.path(categoryName(ctx, data.parent_id), data.name);
}

export function periodsText(ctx: LineContext, periods: MemberRecord['data']['periods']): string {
  const end = (leave: string | null) => (leave === null ? a.facts.open : date(ctx, leave));
  return periods
    .map((p) => a.facts.periodsRange(date(ctx, p.join_date), end(p.leave_date)))
    .join(', ');
}

/** "€40.00 (£34.45)" for an expense or a payment; just the amount in the group currency. */
const moneyText = (
  ctx: LineContext,
  x: { amount: number; currency: string; base_amount: number },
) => formatWithBase(x.amount, x.currency, x.base_amount, baseCurrencyOf(ctx, x.currency));

function payersText(ctx: LineContext, e: ExpenseData): string {
  if (e.payers.length === 1) return who(ctx, e.payers[0]?.member_id ?? '');
  return e.payers
    .map((p) => `${who(ctx, p.member_id)} ${formatAmount(p.amount, e.currency)}`)
    .join(', ');
}

const FIELD_LABELS: Record<string, string> = {
  title: l.title,
  name: t.common.name,
  amount: t.common.amount,
  base_amount: l.baseAmount,
  rate: l.rate,
  category_id: t.common.category,
  parent_id: l.parent,
  preset_id: t.common.preset,
  note: t.common.note,
  from_member_id: t.common.from,
  to_member_id: t.common.to,
  settled_date: t.common.date,
  expense_date: t.common.date,
  method: l.method,
};

export const fieldLabel = (key: string) => FIELD_LABELS[key] ?? l.field(key);

/** Text of one plain field value, or null for a structure that a line cannot show. */
export function showValue(
  key: string,
  value: unknown,
  data: Data,
  ctx: LineContext,
): string | null {
  if (value === null || value === undefined || value === '') return none;
  if (typeof value === 'boolean') return value ? a.facts.open : none;
  if (typeof value === 'number') {
    const currency = typeof data.currency === 'string' ? data.currency : null;
    if (currency === null || !key.endsWith('amount')) return `${value}`;
    // A base amount is always in the group currency, never in the currency of the record.
    return formatAmount(value, key === 'base_amount' ? baseCurrencyOf(ctx, currency) : currency);
  }
  if (typeof value !== 'string') return null;
  if (key.endsWith('member_id')) return who(ctx, value);
  if (key === 'category_id' || key === 'parent_id') return categoryName(ctx, value);
  if (key.endsWith('_date') && /^\d{4}-\d{2}-\d{2}$/.test(value)) return date(ctx, value);
  return value;
}

/** One line for each field of a record that a line can show. */
const genericFacts = (data: Data, ctx: LineContext) =>
  Object.entries(data).flatMap(([key, value]) => {
    const text = showValue(key, value, data, ctx);
    return text === null ? [] : [`${fieldLabel(key)} ${text}`];
  });

/** Field diff of any record data: every plain field, and one line for the structures. */
function flatDiff(before: Data, after: Data, ctx: LineContext): DiffLine[] {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  const lines: DiffLine[] = [];
  let other = false;
  for (const key of keys.filter((k) => !sameJson(before[k], after[k]))) {
    const from = showValue(key, before[key], before, ctx);
    const to = showValue(key, after[key], after, ctx);
    if (from === null || to === null) other = true;
    else lines.push({ label: fieldLabel(key), from, to });
  }
  return other ? [...lines, d.other] : lines;
}

/** One field that a diff compares. */
interface FieldSpec<D> {
  label: string;
  /** Words for one version; `after` is the new version, for context such as the currency. */
  show: (data: D, ctx: LineContext, after: D) => string;
  /** What the diff compares. By default the words. */
  key?: (data: D) => unknown;
  /** A change shows only when this holds. */
  when?: (before: D, after: D, ctx: LineContext) => boolean;
}

/** A field, or a part of the diff with lines of its own (shares, receipt items). */
type DiffPart<D> = FieldSpec<D> | ((before: D, after: D, ctx: LineContext) => DiffLine[]);

function diffFields<D>(
  parts: readonly DiffPart<D>[],
  before: D,
  after: D,
  ctx: LineContext,
): DiffLine[] {
  return parts.flatMap((part): DiffLine[] => {
    if (typeof part === 'function') return part(before, after, ctx);
    const key = part.key ?? ((data: D) => part.show(data, ctx, after));
    if (sameJson(key(before), key(after)) || part.when?.(before, after, ctx) === false) return [];
    return [
      { label: part.label, from: part.show(before, ctx, after), to: part.show(after, ctx, after) },
    ];
  });
}

const itemInputs = (data: ExpenseData): ItemInputs | null =>
  data.split.method === 'item' ? data.split.inputs : null;

/** The inputs without tax codes, coupons, tax groups and the tax mode: what "other" changes. */
function withoutTax(data: ExpenseData): unknown {
  const inputs = itemInputs(data);
  if (inputs === null) return data.split.inputs;
  const rest: Data = { ...inputs };
  delete rest.tax_groups;
  delete rest.tax_included;
  rest.items = inputs.items.map((line) => {
    const plain: Data = { ...line };
    delete plain.tax_code;
    delete plain.coupon;
    return plain;
  });
  return rest;
}

const lineTaxFields = (name: string, currency: string): FieldSpec<ItemLine>[] => [
  { label: d.taxCodeOf(name), key: (x) => x.tax_code ?? null, show: (x) => x.tax_code ?? none },
  {
    label: d.couponOf(name),
    key: (x) => x.coupon ?? 0,
    show: (x) => (x.coupon === undefined ? none : formatAmount(x.coupon, currency)),
  },
];

const taxGroupFields = (code: string, currency: string): FieldSpec<TaxGroup>[] => [
  {
    label: d.taxRateOf(code),
    key: (g) => g.rate ?? null,
    show: (g) => (g.rate === undefined ? none : `${g.rate}%`),
  },
  {
    label: d.taxAmountOf(code),
    key: (g) => g.amount,
    show: (g) => formatAmount(g.amount, currency),
  },
];

const TAX_MODE: FieldSpec<ItemInputs> = {
  label: t.common.tax,
  key: (x) => x.tax_included,
  show: (x) => (x.tax_included ? d.taxIncludedState : d.taxOnTopState),
};

/**
 * The tax part of a receipt edit (04 section 3.11): a line's tax code or coupon, a tax group
 * added, removed or changed, and tax on top versus in the prices. Empty unless both are item splits.
 */
function taxLines(b: ExpenseData, e: ExpenseData, ctx: LineContext): string[] {
  const was = itemInputs(b);
  const now = itemInputs(e);
  if (was === null || now === null) return [];
  const names = new Map<string, string>();
  for (const i of [...b.items, ...e.items]) if (i.kind === 'item') names.set(i.id, i.label);
  const oldLines = new Map<string, ItemLine>(was.items.map((x) => [x.item_id, x]));
  const lines = now.items.flatMap((line) => {
    const prev = oldLines.get(line.item_id);
    const name = names.get(line.item_id)?.trim() || t.common.anItem;
    return prev === undefined ? [] : diffFields(lineTaxFields(name, e.currency), prev, line, ctx);
  });
  const oldGroups = new Map((was.tax_groups ?? []).map((g) => [g.code, g]));
  const newCodes = new Set((now.tax_groups ?? []).map((g) => g.code));
  const groups = (now.tax_groups ?? []).flatMap((g) => {
    const prev = oldGroups.get(g.code);
    if (prev !== undefined) return diffFields(taxGroupFields(g.code, e.currency), prev, g, ctx);
    return [
      d.added(d.taxGroup(g.code), d.taxGroupValue(formatAmount(g.amount, e.currency), g.rate)),
    ];
  });
  const removed = [...oldGroups.keys()]
    .filter((c) => !newCodes.has(c))
    .map((c) => d.removed(d.taxGroup(c)));
  return [...lines, ...groups, ...removed, ...diffFields([TAX_MODE], was, now, ctx)].map(lineText);
}

/** The split method, or what changed in its inputs (tax data on its own lines). */
function splitLines(b: ExpenseData, e: ExpenseData, ctx: LineContext): DiffLine[] {
  const method = (x: ExpenseData) => t.expenses.methods[x.split.method];
  if (b.split.method !== e.split.method)
    return [{ label: t.common.split, from: method(b), to: method(e) }];
  const tax = taxLines(b, e, ctx);
  const otherDiffers = !sameJson(withoutTax(b), withoutTax(e));
  const inputsDiffer = !sameJson(b.split.inputs, e.split.inputs);
  const quiet =
    sameJson(b.shares, e.shares) && (otherDiffers || (inputsDiffer && tax.length === 0));
  return quiet ? [d.splitInputs, ...tax] : tax;
}

/** Each share that changed, was added, or was removed. */
function shareLines(b: ExpenseData, e: ExpenseData, ctx: LineContext): DiffLine[] {
  const ids = [...new Set([...b.shares, ...e.shares].map((s) => s.member_id))];
  return ids.flatMap((id): DiffLine[] => {
    const was = b.shares.find((s) => s.member_id === id);
    const now = e.shares.find((s) => s.member_id === id);
    if (was?.amount === now?.amount) return [];
    if (now === undefined) return [d.shareRemoved(who(ctx, id))];
    const to = formatAmount(now.amount, e.currency);
    if (was === undefined) return [d.shareAdded(who(ctx, id), to)];
    return [{ label: d.shareLabel(who(ctx, id)), from: formatAmount(was.amount, b.currency), to }];
  });
}

const RATE_SOURCES: Record<string, string> = {
  manual: t.currency.diff.sourceManual,
  provisional: t.currency.diff.sourceProvisional,
};

/** What an expense edit lists, in this order. */
const EXPENSE_DIFF: readonly DiffPart<ExpenseData>[] = [
  { label: l.title, show: (x) => x.title },
  {
    label: t.common.amount,
    key: (x) => [x.amount, x.currency],
    show: (x) => formatAmount(x.amount, x.currency),
  },
  {
    // The base amount is in the group currency. In that currency it repeats the amount.
    label: l.baseAmount,
    key: (x) => x.base_amount,
    show: (x, ctx, after) => formatAmount(x.base_amount, baseCurrencyOf(ctx, after.currency)),
    when: (b, e, ctx) => {
      const base = baseCurrencyOf(ctx, e.currency);
      const amountChanged = b.amount !== e.amount || b.currency !== e.currency;
      return !(amountChanged && b.currency === base && e.currency === base);
    },
  },
  { label: l.rate, show: (x) => x.rate },
  {
    label: t.common.rateSource,
    key: (x) => x.rate_source,
    show: (x) => RATE_SOURCES[x.rate_source] ?? t.currency.diff.sourceProvider,
    when: (_, e, ctx) => e.currency !== baseCurrencyOf(ctx, e.currency),
  },
  { label: t.common.date, key: (x) => x.expense_date, show: (x, ctx) => date(ctx, x.expense_date) },
  {
    label: t.common.category,
    key: (x) => x.category_id,
    show: (x, ctx) => categoryName(ctx, x.category_id),
  },
  { label: t.common.paidBy, show: (x, ctx) => payersText(ctx, x) },
  splitLines,
  shareLines,
  (b, e) => (sameJson(b.items, e.items) ? [] : [d.items]),
  {
    label: t.common.preset,
    key: (x) => x.preset_id,
    show: (x) => (x.preset_id === null ? none : d.presetSet),
  },
  { label: t.common.note, key: (x) => x.note, show: (x) => x.note ?? none },
];

/** How the feed shows one kind of entity. Missing parts use the plain field rules. */
interface EntityKind<D> {
  /** Short name, for a sentence. Empty when the record has none. */
  label: (data: D, ctx: LineContext) => string;
  /** Key facts of a new entity. */
  created?: (data: D, ctx: LineContext) => string[];
  /** Full content of one version, for the deleted view and a conflict. Default: `created`. */
  facts?: (data: D, ctx: LineContext) => string[];
  /** A new entity's fields for the change card, as its detail shows them. */
  rows?: (data: D, ctx: LineContext) => PanelRow[];
  amount?: (data: D, ctx: LineContext) => string;
  diff?: readonly DiffPart<D>[];
}

const expenseFacts = (e: ExpenseData, ctx: LineContext) => [
  a.facts.paidBy(payersText(ctx, e)),
  a.facts.date(date(ctx, e.expense_date)),
  a.facts.split(t.expenses.methods[e.split.method]),
];

/** Mapped, so `ENTITIES[type]` keeps the data type of `type`. A batch has nothing to show. */
const ENTITIES: { [K in EntityType]: EntityKind<RecordByType[K]['data']> } = {
  group: {
    label: (x) => x.name,
    diff: [
      { label: t.common.name, show: (x) => x.name },
      { label: t.common.timeZone, show: (x) => x.time_zone },
      { label: l.reminders, show: (x) => (x.pay_reminders === true ? l.on : l.off) },
    ],
  },
  member: {
    label: (x) => x.name,
    created: (x, ctx) => {
      const first = x.periods[0];
      return first === undefined ? [] : [a.facts.activeFrom(date(ctx, first.join_date))];
    },
    facts: (x, ctx) => [
      `${t.common.name} ${x.name}`,
      `${l.periods} ${periodsText(ctx, x.periods)}`,
    ],
    diff: [
      { label: t.common.name, show: (x) => x.name || none },
      { label: l.periods, key: (x) => x.periods, show: (x, ctx) => periodsText(ctx, x.periods) },
      (b, e) => (sameJson(b.payment_handles, e.payment_handles) ? [] : [d.handles]),
    ],
  },
  expense: {
    label: (x) => x.title,
    created: (x, ctx) => [a.facts.newExpense(moneyText(ctx, x)), ...expenseFacts(x, ctx)],
    facts: (x, ctx) => [
      `${l.title} ${x.title}`,
      `${t.common.amount} ${moneyText(ctx, x)}`,
      ...expenseFacts(x, ctx),
    ],
    rows: (x, ctx) => [
      {
        label: t.common.paidBy,
        value: payersText(ctx, x),
        lead: membersLead(
          ctx.state,
          x.payers.map((p) => p.member_id),
        ),
      },
      { label: t.common.date, value: date(ctx, x.expense_date) },
      {
        label: t.common.category,
        value: categoryName(ctx, x.category_id),
        lead: categoryLead(ctx.state, x.category_id),
      },
      {
        label: t.common.split,
        value: t.expenses.detail.splitLine(t.expenses.methods[x.split.method], x.shares.length),
      },
    ],
    amount: (x, ctx) => moneyText(ctx, x),
    diff: EXPENSE_DIFF,
  },
  settlement: {
    label: (x, ctx) => a.facts.pair(who(ctx, x.from_member_id), who(ctx, x.to_member_id)),
    created: (x, ctx) => [
      a.facts.transfer(who(ctx, x.from_member_id), who(ctx, x.to_member_id), moneyText(ctx, x)),
      a.facts.date(date(ctx, x.settled_date)),
    ],
    rows: (x, ctx) => [
      {
        label: t.common.from,
        value: who(ctx, x.from_member_id),
        lead: membersLead(ctx.state, [x.from_member_id]),
      },
      {
        label: t.common.to,
        value: who(ctx, x.to_member_id),
        lead: membersLead(ctx.state, [x.to_member_id]),
      },
      { label: t.common.date, value: date(ctx, x.settled_date) },
    ],
    amount: (x, ctx) => moneyText(ctx, x),
  },
  preset: { label: (x) => x.name },
  recurring: { label: (x) => x.title },
  category: { label: (x, ctx) => categoryStateLabel(ctx, x) },
  attachment: { label: (x) => x.mime, created: (x) => [a.facts.file(x.mime)] },
  comment: { label: (x, ctx) => expenseTitle(ctx, x.expense_id), created: (x) => [x.text] },
  budget: {
    label: (x, ctx) =>
      x.category_id === null ? t.common.wholeGroup : categoryName(ctx, x.category_id),
    created: (x, ctx) => [t.budget.activity.amount(groupMoney(ctx, x.amount))],
    diff: [{ label: t.budget.activity.amountLabel, show: (x, ctx) => groupMoney(ctx, x.amount) }],
  },
  item_name: {
    label: (x) => x.printed_name,
    created: (x) => [x.name],
    diff: [{ label: t.common.name, show: (x) => x.name }],
  },
  batch: { label: () => '' },
};

/** A batch that never committed has no data. */
export const dataOf = (record: EntityRecord): Data => (isRecord(record.data) ? record.data : {});

/** Null for a type this version does not know. */
export const entityTypeFrom = (text: string): EntityType | null => {
  const parsed = EntityType.safeParse(text);
  return parsed.success ? parsed.data : null;
};

/** A batch has no record to show, so it gives null too. */
export function entityTypeOf(event: { entity_type: string }): EntityType | null {
  const type = entityTypeFrom(event.entity_type);
  return type === 'batch' ? null : type;
}

export function entityTypeIn(state: ProjectionState, id: string): EntityType | null {
  const shown = ENTITY_TYPES.filter((type) => type !== 'batch');
  return shown.find((type) => getRecord(state, type, id) !== undefined) ?? null;
}

/** A view of a record whose entity type `type` names (both read from one event or revision). */
type View<R> = <K extends EntityType>(type: K, record: RecordByType[K], ctx: LineContext) => R;

export const entityLabel: View<string> = (type, record, ctx) =>
  ENTITIES[type].label(record.data, ctx);

export const amountOf: View<string> = (type, record, ctx) =>
  ENTITIES[type].amount?.(record.data, ctx) ?? '';

/** Key facts of a new entity: what a "created" entry shows. */
export const createdLines: View<string[]> = (type, record, ctx) =>
  ENTITIES[type].created?.(record.data, ctx) ?? genericFacts(dataOf(record), ctx);

/** Rows of a new entity for the change card: its fields, or its key facts as plain lines. */
export const createdRows: View<PanelRow[]> = (type, record, ctx) =>
  ENTITIES[type].rows?.(record.data, ctx) ?? createdLines(type, record, ctx).map(panelRowOf);

/** Full content of one version, for the deleted view and for a conflict version. */
export const factLines: View<string[]> = (type, record, ctx) =>
  ENTITIES[type].facts?.(record.data, ctx) ?? createdLines(type, record, ctx);

/** Lines of a delete: what was removed. */
export const removedLines: View<string[]> = (type, record, ctx) => [
  a.facts.removed(entityLabel(type, record, ctx), amountOf(type, record, ctx)).trim(),
  ...(type === 'expense' ? createdLines(type, record, ctx).slice(1) : []),
];

/** Record flags that mark a state other than active, and the state each one means. */
export const STATUS_FLAGS = {
  deleted: 'deleted',
  removed: 'deleted',
  cleared: 'deleted',
  archived: 'archived',
  paused: 'paused',
} as const;

const STATE_WORDS = {
  active: t.common.active,
  deleted: t.common.deleted,
  archived: t.common.archived,
  paused: t.common.paused,
};

function stateOf(record: EntityRecord): string {
  const flags: Data = { ...record };
  const set = Object.entries(STATUS_FLAGS).find(([key]) => flags[key] === true);
  return STATE_WORDS[set?.[1] ?? 'active'];
}

/**
 * Field changes between two versions of one entity (`before` undefined for a first version), with
 * a status line for a change of state (delete, restore, archive, pause).
 */
export function diffChanges<K extends EntityType>(
  type: K,
  before: RecordByType[K] | undefined,
  after: RecordByType[K],
  ctx: LineContext,
): DiffLine[] {
  if (before === undefined) return createdLines(type, after, ctx);
  const parts = ENTITIES[type].diff;
  const lines =
    parts === undefined
      ? flatDiff(dataOf(before), dataOf(after), ctx)
      : diffFields(parts, before.data, after.data, ctx);
  const [was, now] = [stateOf(before), stateOf(after)];
  return was === now ? lines : [...lines, d.deletedState(was, now)];
}

/** Keys for lines of text that may repeat (two shares of the same amount, two edited "Lunch"s). */
export function keyedLines(texts: readonly string[]): { key: string; text: string }[] {
  const seen = new Map<string, number>();
  return texts.map((text) => {
    const n = (seen.get(text) ?? 0) + 1;
    seen.set(text, n);
    return { key: `${n}:${text}`, text };
  });
}
