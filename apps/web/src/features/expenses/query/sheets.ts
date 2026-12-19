import { SYNTAX, specOf, type Filter, type QueryContext } from './keys';
import type { ParsedQuery, QueryNode } from './parse';
import { groupOf, removeSpan } from './text';
import { RELATIVE_DAYS, addDays, dayToken, type DaySpan } from './values';

/**
 * Writing in the search field: the value suggestions while a value is typed (`paid:ti`), the
 * tokens of the filter row, and the Category, Paid by and Date sheets (boards
 * ExpensesFilterCategory, ExpensesFilterPaidBy, ExpensesDatePicker; gaps 54 and 60), which read
 * the operators the query holds and write new ones in their place.
 */

/** Most value suggestions shown at once. */
const MAX_VALUE_SUGGESTIONS = 5;

/** The word being typed: the last one, unless the query ends in a space. */
function wordBeingTyped(query: string): string {
  return /\s$/.test(query) ? '' : (query.split(/\s+/).pop() ?? '');
}

/** Whole operators (`paid:tiago`) that finish the word being typed. Empty when none fits. */
export function valueSuggestions(query: string, ctx: QueryContext): string[] {
  const word = wordBeingTyped(query);
  const syntax = SYNTAX.find((s) => word.startsWith(s.text));
  const offers = syntax === undefined ? undefined : specOf(syntax.key).offers;
  if (syntax === undefined || offers === undefined) return [];
  const typed = word.slice(syntax.text.length).toLowerCase();
  return offers(ctx)
    .filter((v) => v.startsWith(typed) && v !== typed)
    .slice(0, MAX_VALUE_SUGGESTIONS)
    .map((v) => syntax.text + v);
}

/** The query with the word being typed replaced by `operator` and a space. */
export function replaceWordBeingTyped(query: string, operator: string): string {
  return `${query.slice(0, query.length - wordBeingTyped(query).length)}${operator} `;
}

/**
 * The query with a token added at the end. A key (`paid:`), `@`, `>` and `-` are left open for
 * the value; a whole word (`OR`, `@me`) gets a space after it.
 */
export function addToken(query: string, token: string): string {
  const open = token.endsWith(':') || token === '@' || token === '>' || token === '-';
  const base = query.trimEnd();
  return `${base === '' ? '' : `${base} `}${token}${open ? '' : ' '}`;
}

/** The operator a sheet writes: `in:` for a top-level category, `paid:` for a member. */
export type PickKey = 'in' | 'paid';

/** What the query picks for one sheet: the ids, and where their operators stand in the query. */
interface Picked {
  ids: string[];
  spans: { start: number; end: number }[];
}

/** The member a `paid:` filter names, or the top-level category an `in:` filter names. */
function idOf(filter: Filter, key: PickKey, ctx: QueryContext): string | null {
  if (filter.key === 'paid' && key === 'paid') return filter.memberId;
  if (filter.key !== 'in' || key !== 'in') return null;
  // A sub-category's filter does not hold its parent.
  const top = ctx.categories.find((c) => c.parentId === null && filter.categoryIds.has(c.id));
  return top?.id ?? null;
}

/** The ids of a top-level term the sheet owns: one operator of the key, or an OR of only those. */
function idsOf(node: QueryNode, key: PickKey, ctx: QueryContext): string[] | null {
  const ids = (groupOf(node, ctx)?.filters ?? []).map((f) => idOf(f, key, ctx));
  const known = ids.filter((id) => id !== null);
  return ids.length === 0 || known.length < ids.length ? null : known;
}

/** What the query picks for the sheet of `key`. A NOT, a mixed OR or a sub-category stays out. */
export function pickedOf(parsed: ParsedQuery, key: PickKey, ctx: QueryContext): Picked {
  const picked: Picked = { ids: [], spans: [] };
  for (const node of parsed.terms) {
    const ids = idsOf(node, key, ctx);
    if (ids === null) continue;
    for (const id of ids) if (!picked.ids.includes(id)) picked.ids.push(id);
    picked.spans.push({ start: node.start, end: node.end });
  }
  return picked;
}

/** The operator that picks one id: `paid:me`, `paid:ines`, `in:eating-out`. */
export function pickOperator(key: PickKey, id: string, ctx: QueryContext): string {
  if (key === 'in') return `in:${ctx.categories.find((c) => c.id === id)?.handle ?? id}`;
  if (id === ctx.meId) return 'paid:me';
  return `paid:${ctx.members.find((m) => m.id === id)?.handle ?? id}`;
}

/** The operator text for the ticked ids: one, or several joined with OR. Empty for none. */
export function pickText(key: PickKey, ids: readonly string[], ctx: QueryContext): string {
  return ids.map((id) => pickOperator(key, id, ctx)).join(' OR ');
}

/** The query without the sheet's old operators: what the other filters leave. */
export function withoutPicked(query: string, picked: Picked): string {
  const spans = [...picked.spans].sort((a, b) => b.start - a.start);
  return spans.reduce((out, span) => removeSpan(out, span.start, span.end), query).trim();
}

/** The query with the sheet's operators replaced by the ticked ids, written at the end. */
export function withPicks(
  query: string,
  picked: Picked,
  key: PickKey,
  ids: readonly string[],
  ctx: QueryContext,
): string {
  const kept = withoutPicked(query, picked);
  const text = pickText(key, ids, ctx);
  if (text === '') return kept;
  return kept === '' ? `${text} ` : `${kept} ${text} `;
}

/*
 * The Date sheet. Range writes `date:3jun..7jun`, Day `date:3jun`, After `after:3jun`, Before
 * `before:3jun` (the day itself is not included in After and Before).
 */

type DateMode = 'range' | 'day' | 'after' | 'before';

export interface DatePick {
  mode: DateMode;
  /** The first day picked, or null before any tap. */
  from: string | null;
  /** The last day of a range, or null while only the first is picked. Day/After/Before: = from. */
  to: string | null;
}

export const DATE_MODES: readonly DateMode[] = ['range', 'day', 'after', 'before'];

/** The pick each date filter reads back as. */
const PICK_OF: Record<'date' | 'after' | 'before', (span: DaySpan) => DatePick> = {
  date: (span) => ({ mode: span.from === span.to ? 'day' : 'range', ...span }),
  after: (span) => ({ mode: 'after', from: span.to, to: span.to }),
  before: (span) => ({ mode: 'before', from: span.from, to: span.from }),
};

/** A top-level date filter, read back as a pick. */
function dateFilterOf(node: QueryNode) {
  const filter = node.kind === 'filter' ? node.filter : null;
  const isDate = filter?.key === 'date' || filter?.key === 'after' || filter?.key === 'before';
  return isDate ? filter : null;
}

/** What the query picks for the Date sheet: its top-level date operators and the first one's dates. */
export function datePickedOf(parsed: ParsedQuery): { pick: DatePick | null; picked: Picked } {
  const dates = parsed.terms.filter((node) => dateFilterOf(node) !== null);
  const first = dates[0] && dateFilterOf(dates[0]);
  const pick = first ? PICK_OF[first.key](first.span) : null;
  return { pick, picked: { ids: [], spans: dates.map(({ start, end }) => ({ start, end })) } };
}

/** The operator of a pick, or '' while it is not complete. */
export function dateOperatorOf(pick: DatePick, today: string): string {
  if (pick.from === null) return '';
  const from = dayToken(pick.from, today);
  if (pick.mode !== 'range') return `${pick.mode === 'day' ? 'date' : pick.mode}:${from}`;
  if (pick.to === null) return '';
  return pick.to === pick.from ? `date:${from}` : `date:${from}..${dayToken(pick.to, today)}`;
}

/** A tap on a day: Range takes a first then a last day, and a third tap starts again. */
export function tapDay(pick: DatePick, day: string): DatePick {
  if (pick.mode !== 'range') return { ...pick, from: day, to: day };
  if (pick.from === null || pick.to !== null) return { ...pick, from: day, to: null };
  return day < pick.from ? { ...pick, from: day, to: pick.from } : { ...pick, to: day };
}

/** A change of mode keeps the first day picked. */
export function withMode(pick: DatePick, mode: DateMode): DatePick {
  return { mode, from: pick.from, to: mode === 'range' ? pick.to : pick.from };
}

/** The quick picks, as the words the search reads them from. */
const PRESETS = {
  today: 'today',
  yesterday: 'yesterday',
  week: 'this week',
  month: 'this month',
  lastMonth: 'last month',
  year: 'this year',
} as const;

type DatePreset = keyof typeof PRESETS;

/** The quick picks of a mode: Day picks one day (board ExpensesDatePickerDay), the rest spans. */
export function presetsOf(mode: DateMode): readonly DatePreset[] {
  return mode === 'day' ? ['today', 'yesterday'] : ['today', 'week', 'month', 'lastMonth', 'year'];
}

/** The days of a preset chip; the week starts on Monday. */
export function presetSpan(preset: DatePreset, today: string): DaySpan {
  return RELATIVE_DAYS[PRESETS[preset]](today);
}

/** A pick of a preset: Day keeps one day, the rest become a range. */
export function pickOfPreset(preset: DatePreset, mode: DateMode, today: string): DatePick {
  const span = presetSpan(preset, today);
  return mode === 'day' ? { mode, from: span.from, to: span.from } : { mode: 'range', ...span };
}

/** A range with only its first day tapped (board ExpensesDatePickerHalf). */
export function isHalf(pick: DatePick): boolean {
  return pick.mode === 'range' && pick.from !== null && pick.to === null;
}

/** Is a day shaded between the ends: inside a range, after an After day, before a Before day. */
export function isInside(pick: DatePick, day: string): boolean {
  if (pick.from === null) return false;
  if (pick.mode === 'after') return day > pick.from;
  if (pick.mode === 'before') return day < pick.from;
  return pick.mode === 'range' && pick.to !== null && day > pick.from && day < pick.to;
}

/** The month shown, as "2026-06", moved by some months. */
export function movedMonth(month: string, by: number): string {
  const at = new Date(`${month}-01T00:00:00Z`);
  at.setUTCMonth(at.getUTCMonth() + by);
  return at.toISOString().slice(0, 7);
}

/**
 * The weeks of a month ("2026-06") for the calendar, Monday first. The first and last weeks run
 * into the months around it: those days are not part of the month (`day.startsWith(month)`).
 */
export function monthWeeks(month: string): string[][] {
  const first = `${month}-01`;
  const lead = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
  const days: string[] = [];
  let day = addDays(first, -lead);
  while (day < first || day.startsWith(month) || days.length % 7 !== 0) {
    days.push(day);
    day = addDays(day, 1);
  }
  return Array.from({ length: days.length / 7 }, (_, i) => days.slice(i * 7, i * 7 + 7));
}

/** Where a range runs past the month shown, "2026-06" (board ExpensesDatePickerMonths). */
export function rangeOutside(
  pick: DatePick,
  month: string,
): { startsBefore: string | null; endsAfter: string | null } {
  const first = `${month}-01`;
  const last = addDays(`${movedMonth(month, 1)}-01`, -1);
  const { from, to } = pick;
  if (pick.mode !== 'range' || from === null || to === null || to < first || from > last) {
    return { startsBefore: null, endsAfter: null };
  }
  return { startsBefore: from < first ? from : null, endsAfter: to > last ? to : null };
}
