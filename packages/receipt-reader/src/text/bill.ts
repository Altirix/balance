import { at, daysInMonth } from '@balance/core';
import type { BillLine } from '@balance/core';
import {
  IsoDate,
  MAX_MINOR_AMOUNT,
  MAX_YEAR,
  MIN_YEAR,
  MinorAmount,
  PositiveMinorAmount,
} from '@balance/schema';
import type { OcrBox, OcrLine, OcrPage } from './types';

/*
 * The bill reader: the text of a supplier's bill (a PDF text layer, or OCR lines) as charge and
 * credit lines with the dates they cover, for `spreadBill` in core. A line ends with an amount;
 * its dates are a range on it, else a bare range on the line above, else the bill's period (one
 * date makes a one day line; a date with no year takes the year nearest the bill's earliest full
 * date). Credit words, a minus, or a credits heading make a credit. Totals, balances and payments
 * are no lines: they check the lines and the supplier balance. Discounts a line already shows
 * (`£52.00 £28.00` over discounts adding up to the gap) are not charged again.
 *
 * The reading is the boundary of the bill path (review IP-4): every date is a calendar date in the
 * schema's years and every amount a minor amount the schema takes; a line out of range is left out.
 */

export interface BillReadingLine extends BillLine {
  readonly label: string;
  readonly source: number;
}

export interface BillPayment {
  readonly on: string | null;
  readonly amount: number;
}

export interface BillReading {
  readonly period: { readonly from: string; readonly to: string } | null;
  readonly lines: readonly BillReadingLine[];
  readonly payments: readonly BillPayment[];
  readonly total: number | null;
  readonly check: 'adds-up' | 'differs' | 'none';
}

const BILL_MAX_LINES = 5_000;
const BILL_MAX_LINE_LENGTH = 1_000;
/**
 * Cells (text lines) of one PDF page that are put into rows: `billRows`, and the whole lines of a
 * PDF attachment's magnifier.
 */
export const PDF_PAGE_MAX_CELLS = 2_000;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const NAMED = String.raw`(\d{1,2})(?:st|nd|rd|th)?[\s-]+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:,?[\s-]+(\d{4}))?`;
const NUMERIC = String.raw`(\d{1,2})[/.](\d{1,2})[/.](\d{4}|\d{2})`;
const DATE = new RegExp(`${NAMED}|${NUMERIC}`, 'gi');
const RANGE_GAP = /^\s*(?:-|–|—|to|until)\s*$/i;
const AMOUNT =
  /(?:([-−+]) {0,3})?£ ?(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})(?!\d)(?: {0,3}(cr\b|credit\b|debit\b))?/gi;

const CREDIT_BEFORE = /\bcredit {0,3}$/i;

const BALANCE =
  /\b(previous balance|new balance|balance from|balance brought forward|account balance|current balance|balance (was|is))\b|^\s*balance(?=\s{2,}|:|$)/i;
const TOTAL =
  /\b(total charges?|total charge for this bill|total bill( statement)?|charges this bill|bill total|annual charge|total)\b/i;
const NOT_A_LINE =
  /\b(balance|brought forward|carried forward|amount due|to pay|you have paid|payments? (made|received|taken)|one off payment|paid|direct debit|thank you|instal?ments?)\b/i;
const PAYMENT_WORDS =
  /\b(direct debit|payments? (made|received|taken)|one off payment|collection)\b/i;
const REFUNDS_HEADING = /\b(refunded you|refunds? (made|paid|sent))\b/i;
const PAYMENTS_HEADING =
  /\b(payments? (made|received|taken|summary)|you have paid|your payments)\b/i;
const CREDIT_WORDS =
  /\b(credit(ed)?|refund(ed)?|reversed|reversal|discount(ed)?|free|rebate|gesture|compensation|goodwill)\b/i;
const CHARGES_HEADING = /\b(charged you|your charges|charges)\b/i;
const CREDITS_HEADING = /\b(credited you|your credits|credits)\b/i;

interface Day {
  readonly day: number;
  readonly month: number;
  readonly year: number | null;
  readonly index: number;
  readonly end: number;
}

function datesIn(text: string): Day[] {
  const out: Day[] = [];
  for (const m of text.matchAll(DATE)) {
    const index = m.index;
    if (m[2] !== undefined) {
      out.push({
        day: Number(m[1]),
        month: MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1,
        year: m[3] === undefined ? null : Number(m[3]),
        index,
        end: index + m[0].length,
      });
    } else {
      const y = m[6] ?? '';
      out.push({
        day: Number(m[4]),
        month: Number(m[5]),
        year: y.length === 2 ? 2000 + Number(y) : Number(y),
        index,
        end: index + m[0].length,
      });
    }
  }
  return out.filter(isCalendarDay);
}

function isCalendarDay(d: Day): boolean {
  if (d.month < 1 || d.month > 12 || d.day < 1) return false;
  if (d.year === null) return d.day <= daysInMonth(MIN_YEAR, d.month);
  return d.year >= MIN_YEAR && d.year <= MAX_YEAR && d.day <= daysInMonth(d.year, d.month);
}

function iso(year: number, month: number, day: number): string {
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

interface RawRange {
  readonly from: Day;
  readonly to: Day;
}

function rangeIn(text: string): RawRange | null {
  const days = datesIn(text);
  for (let i = 0; i + 1 < days.length; i += 1) {
    const a = at(days, i);
    const b = at(days, i + 1);
    const gap = text.slice(a.end, b.index);
    // Two full dates with only space between are a range too (a period printed in columns).
    const spaced = /^\s+$/.test(gap) && a.year !== null && b.year !== null;
    if (RANGE_GAP.test(gap) || spaced) return { from: a, to: b };
  }
  return null;
}

function dayOf(year: number, month: number, day: number): number {
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

function fillRange(range: RawRange, anchor: number | null): { from: string; to: string } | null {
  const wraps =
    range.from.month > range.to.month ||
    (range.from.month === range.to.month && range.from.day > range.to.day);
  const known =
    range.to.year ?? (range.from.year === null ? null : range.from.year + (wraps ? 1 : 0));
  let toYear = known;
  if (toYear === null) {
    if (anchor === null) return null;
    const near = new Date(anchor * 86_400_000).getUTCFullYear();
    let best = Number.POSITIVE_INFINITY;
    for (const y of [near - 1, near, near + 1]) {
      const mid =
        (dayOf(wraps ? y - 1 : y, range.from.month, range.from.day) +
          dayOf(y, range.to.month, range.to.day)) /
        2;
      if (Math.abs(mid - anchor) < best) {
        best = Math.abs(mid - anchor);
        toYear = y;
      }
    }
  }
  if (toYear === null) return null;
  const fromYear = range.from.year ?? (wraps ? toYear - 1 : toYear);
  return {
    from: iso(fromYear, range.from.month, range.from.day),
    to: iso(toYear, range.to.month, range.to.day),
  };
}

interface Amount {
  readonly minor: number;
  readonly negative: boolean;
  readonly debit: boolean;
}

function amountsIn(text: string): Amount[] {
  const out: Amount[] = [];
  for (const m of text.matchAll(AMOUNT)) {
    const whole = Number((m[2] ?? '0').replace(/,/g, ''));
    const minor = whole * 100 + Number(m[3]);
    // Too many digits for money: not an amount (it would not be a safe integer either).
    if (!(minor <= MAX_MINOR_AMOUNT)) continue;
    const suffix = (m[4] ?? '').toLowerCase();
    // `Balance   Credit £24.88`: the word before the amount says so too. Only the few
    // characters before the amount are tested, so many amounts on a line stay linear.
    const creditBefore = CREDIT_BEFORE.test(text.slice(Math.max(0, m.index - 10), m.index));
    out.push({
      minor,
      negative:
        m[1] === '-' || m[1] === '−' || suffix === 'cr' || suffix === 'credit' || creditBefore,
      debit: suffix === 'debit',
    });
  }
  return out;
}

function upToLastAmount(text: string): string {
  let end = -1;
  for (const m of text.matchAll(AMOUNT)) end = m.index + m[0].length;
  return end < 0 ? text : text.slice(0, end);
}

function labelOf(text: string): string {
  return text
    .replace(DATE, ' ')
    .replace(AMOUNT, ' ')
    .replace(/\s+/g, ' ')
    .replace(/ (?:-|–|—|to|until) /gi, ' ')
    .trim();
}

function billAnchor(texts: readonly string[]): number | null {
  let earliest: number | null = null;
  for (const text of texts) {
    for (const d of datesIn(text)) {
      if (d.year === null) continue;
      const day = dayOf(d.year, d.month, d.day);
      if (earliest === null || day < earliest) earliest = day;
    }
  }
  return earliest;
}

function yearNear(d: Day, anchor: number | null): number | null {
  if (d.year !== null) return d.year;
  if (anchor === null) return null;
  const near = new Date(anchor * 86_400_000).getUTCFullYear();
  let best: number | null = null;
  for (const y of [near - 1, near, near + 1]) {
    if (
      best === null ||
      Math.abs(dayOf(y, d.month, d.day) - anchor) < Math.abs(dayOf(best, d.month, d.day) - anchor)
    )
      best = y;
  }
  return best;
}

const HEADING_MAX = 40;

interface Section {
  kind: 'charge' | 'credit' | 'payments' | 'refunds' | null;
}

function headingKind(text: string): Section['kind'] | undefined {
  if (text.trim().length > HEADING_MAX) return undefined;
  if (REFUNDS_HEADING.test(text)) return 'refunds';
  if (CREDITS_HEADING.test(text)) return 'credit';
  if (CHARGES_HEADING.test(text)) return 'charge';
  if (PAYMENTS_HEADING.test(text)) return 'payments';
  return undefined;
}

interface Anchor {
  readonly at: number;
  readonly kind: 'total' | 'balance';
  readonly amount: number;
}

type PaidAt = { readonly at: number; readonly amount: number };

type Candidate = BillReadingLine & { list: number | null };

type Range = { from: string; to: string };

interface ReadState {
  readonly anchor: number | null;
  readonly period: Range | null;
  readonly lines: Candidate[];
  readonly anchors: Anchor[];
  readonly payments: BillPayment[];
  readonly paidAt: PaidAt[];
  section: Section['kind'];
  pending: Range | null;
  pendingLabel: string;
}

function billPeriod(texts: readonly string[], anchor: number | null): Range | null {
  for (const text of texts) {
    const r = rangeIn(text);
    const filled = r === null ? null : fillRange(r, anchor);
    if (filled !== null) return filled;
  }
  return null;
}

/** Reads the lines of one bill (see the rules above). */
export function readBill(all: readonly string[]): BillReading {
  const texts = all.slice(0, BILL_MAX_LINES).map((t) => t.slice(0, BILL_MAX_LINE_LENGTH));
  const anchor = billAnchor(texts);
  const state: ReadState = {
    anchor,
    period: billPeriod(texts, anchor),
    lines: [],
    anchors: [],
    payments: [],
    paidAt: [],
    section: null,
    pending: null,
    pendingLabel: '',
  };
  texts.forEach((full, source) => readLine(state, upToLastAmount(full), source));
  const { lines, anchors } = state;
  const group = checkedGroup(lines, anchors, state.paidAt);
  const kept = dropShownDiscounts(group?.lines ?? lines);
  return bounded({
    period: state.period,
    lines: kept,
    payments: state.payments,
    total: group?.total ?? anchors.find((a) => a.kind === 'total')?.amount ?? null,
    check:
      group !== null ? 'adds-up' : anchors.length === 0 || kept.length === 0 ? 'none' : 'differs',
  });
}

const isDate = (text: string): boolean => IsoDate.safeParse(text).success;

function bounded(reading: BillReading): BillReading {
  const { period, total } = reading;
  return {
    ...reading,
    period: period !== null && isDate(period.from) && isDate(period.to) ? period : null,
    lines: reading.lines.filter(
      (l) => isDate(l.from) && isDate(l.to) && PositiveMinorAmount.safeParse(l.amount).success,
    ),
    payments: reading.payments.map((p) => (p.on === null || isDate(p.on) ? p : { ...p, on: null })),
    total: total !== null && MinorAmount.safeParse(total).success ? total : null,
  };
}

function readLine(state: ReadState, text: string, source: number): void {
  const amounts = amountsIn(text);
  const range = rangeIn(text);
  const filled = range === null ? null : fillRange(range, state.anchor);
  const last = amounts.at(-1);
  if (last === undefined) {
    readWords(state, text, filled, source);
    return;
  }
  const above = state.pending;
  const aboveLabel = state.pendingLabel;
  state.pendingLabel = '';
  state.pending = null;
  if (anchorLine(state, text, last)) return;
  const days = datesIn(text);
  const label = labelOf(text) || (above !== null ? aboveLabel : '');
  if (
    moneyLine(state, text, last, label === '' && days.length === 1 && filled === null, days, filled)
  )
    return;
  const dates = lineDates(state, filled ?? above, days);
  if (dates === null) return;
  // A credit word makes a credit. Else a heading says what its lines are, whatever sign the
  // bill prints (some print charges as minus, taken from the balance); with no heading, a minus
  // makes a credit.
  const credit =
    state.section === 'credit' ||
    CREDIT_WORDS.test(text) ||
    (state.section !== 'charge' && last.negative);
  state.lines.push({
    kind: credit ? 'credit' : 'charge',
    amount: last.minor,
    from: dates.from,
    to: dates.to,
    label,
    source,
    list: amounts.length > 1 ? at(amounts, 0).minor : null,
  });
}

function readWords(state: ReadState, text: string, filled: Range | null, source: number): void {
  // A heading is the first column of its row: text after a wide gap is a side note.
  const heading = headingKind(text.split(/\s{3,}/)[0] ?? '');
  if (heading !== undefined) state.section = heading;
  // A range in brackets under a line is that line's own period (`Reversed charge  24th Feb.
  // 2026  + £20.34`, then `(16th Aug. 2023 - 22nd Sept. 2023)`); a bare one is for the next.
  const previous = state.lines.at(-1);
  if (filled !== null && /^\s*\(/.test(text) && previous?.source === source - 1) {
    state.lines[state.lines.length - 1] = { ...previous, from: filled.from, to: filled.to };
  } else if (filled !== null) state.pending = filled;
  else if (heading === undefined) state.pendingLabel = labelOf(text);
}

function anchorLine(state: ReadState, text: string, last: Amount): boolean {
  const lineIndex = state.lines.length;
  if (BALANCE.test(text)) {
    const signed = last.negative ? -last.minor : last.minor;
    state.anchors.push({
      at: lineIndex,
      kind: 'balance',
      amount: last.debit ? -last.minor : signed,
    });
    return true;
  }
  if (TOTAL.test(text) && !NOT_A_LINE.test(text)) {
    state.anchors.push({ at: lineIndex, kind: 'total', amount: last.minor });
    return true;
  }
  return false;
}

function moneyLine(
  state: ReadState,
  text: string,
  last: Amount,
  bare: boolean,
  days: readonly Day[],
  filled: Range | null,
): boolean {
  const money = state.section === 'payments' || state.section === 'refunds';
  if (!money && !bare && !NOT_A_LINE.test(text)) return false;
  // A refund is a payment back to the customer: it counts against the payments.
  const paid = state.section === 'refunds' ? -last.minor : last.minor;
  if (money || bare || PAYMENT_WORDS.test(text))
    state.paidAt.push({ at: state.lines.length, amount: paid });
  const day = days[0];
  if ((money || bare) && day !== undefined && filled === null) {
    const y = yearNear(day, state.anchor);
    state.payments.push({ on: y === null ? null : iso(y, day.month, day.day), amount: paid });
  }
  return true;
}

function lineDates(state: ReadState, range: Range | null, days: readonly Day[]): Range | null {
  const day = days[0];
  if (range === null && days.length === 1 && day !== undefined) {
    const y = yearNear(day, state.anchor);
    if (y !== null) return { from: iso(y, day.month, day.day), to: iso(y, day.month, day.day) };
  }
  return range ?? state.period ?? dayOfBill(state.anchor);
}

function dayOfBill(anchor: number | null): { from: string; to: string } | null {
  if (anchor === null) return null;
  const d = new Date(anchor * 86_400_000);
  const day = iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  return { from: day, to: day };
}

function checkedGroup(
  lines: readonly Candidate[],
  anchors: readonly Anchor[],
  paidAt: readonly PaidAt[],
): { lines: Candidate[]; total: number | null } | null {
  // Where a group can start: the top, or an anchor; nearest to the end first.
  const starts = [...new Set([0, ...anchors.map((a) => a.at)])].sort((a, b) => b - a);
  // Balance moves first: a bill's summary runs from one balance to the next, while totals can
  // close a part of it (the charges before the credits) or its detail pages.
  const ordered = [
    ...anchors.filter((a) => a.kind === 'balance'),
    ...anchors.filter((a) => a.kind === 'total'),
  ];
  for (const end of ordered) {
    const found =
      end.kind === 'total'
        ? totalGroup(lines, end, anchors)
        : balanceGroup(lines, end, anchors, starts, paidAt);
    if (found !== null) return found;
  }
  return null;
}

type Found = { lines: Candidate[]; total: number | null } | null;

function counted(amount: number): number {
  return amount > 0 ? amount : 0;
}

class GroupSums {
  charges = 0;
  credits = 0;
  hasCharge = false;
  hasCredit = false;
  private start: number;

  constructor(
    private readonly lines: readonly Candidate[],
    private readonly end: number,
  ) {
    this.start = end;
  }

  get net(): number {
    return this.charges - this.credits;
  }

  growTo(start: number): void {
    while (this.start > start) {
      this.start -= 1;
      const line = this.lines[this.start];
      if (line !== undefined) this.add(line);
    }
  }

  private add(line: Candidate): void {
    if (line.kind === 'credit') {
      this.hasCredit = true;
      this.credits += counted(line.amount);
      return;
    }
    this.hasCharge = true;
    this.charges += counted(line.amount);
    const run = shownDiscounts(this.lines, this.start, this.end);
    this.credits -= run.reduce((n, j) => n + counted(this.lines[j]?.amount ?? 0), 0);
  }
}

/** The credit lines right under a line with two amounts that add up to the gap between them. */
function shownDiscounts(lines: readonly Candidate[], i: number, end = lines.length): number[] {
  const line = lines[i];
  if (line === undefined || line.list === null) return [];
  const gap = line.list - line.amount;
  let sum = 0;
  const run: number[] = [];
  for (let j = i + 1; j < end && lines[j]?.kind === 'credit'; j += 1) {
    sum += lines[j]?.amount ?? 0;
    run.push(j);
    if (sum >= gap) break;
  }
  return sum === gap && gap > 0 ? run : [];
}

class TakenFromEnd<T extends { readonly at: number }> {
  private next: number;

  constructor(private readonly list: readonly T[]) {
    this.next = list.length - 1;
  }

  take(start: number): T[] {
    const out: T[] = [];
    for (let item = this.list[this.next]; item !== undefined && item.at >= start;) {
      out.push(item);
      this.next -= 1;
      item = this.list[this.next];
    }
    return out;
  }
}

function floorOf(anchors: readonly Anchor[], end: Anchor): number {
  let floor = 0;
  for (const a of anchors) if (a.at < end.at && a.at > floor) floor = a.at;
  return floor;
}

function totalGroup(lines: readonly Candidate[], end: Anchor, anchors: readonly Anchor[]): Found {
  const floor = floorOf(anchors, end);
  const sums = new GroupSums(lines, end.at);
  for (let start = end.at - 1; start >= floor; start -= 1) {
    sums.growTo(start);
    if (end.amount === sums.charges || end.amount === sums.net) {
      return { lines: lines.slice(start, end.at), total: end.amount };
    }
  }
  return null;
}

function balanceGroup(
  lines: readonly Candidate[],
  end: Anchor,
  anchors: readonly Anchor[],
  starts: readonly number[],
  paidAt: readonly PaidAt[],
): Found {
  const sums = new GroupSums(lines, end.at);
  const payments = new TakenFromEnd(paidAt);
  payments.take(end.at + 1);
  const balances = new TakenFromEnd(anchors);
  const moves = new Set<number>();
  const openingAtZero = anchors.some((x) => x.kind === 'balance' && x.at === 0);
  let paid = 0;
  for (const start of starts.filter((s) => s < end.at)) {
    sums.growTo(start);
    for (const p of payments.take(start)) paid += p.amount;
    for (const before of balances.take(start)) {
      if (before !== end && before.kind === 'balance' && before.at < end.at) {
        moves.add(Math.abs(end.amount - before.amount));
      }
    }
    if (start === 0 && !openingAtZero) moves.add(Math.abs(end.amount));
    const { net } = sums;
    if (net === 0 && !(sums.hasCharge && sums.hasCredit)) continue;
    if (moves.has(Math.abs(net - paid)) || moves.has(Math.abs(net + paid))) {
      return { lines: lines.slice(start, end.at), total: net };
    }
  }
  return null;
}

function dropShownDiscounts(lines: readonly Candidate[]): BillReadingLine[] {
  const drop = new Set(
    lines.flatMap((line, i) => (line.kind === 'charge' ? shownDiscounts(lines, i) : [])),
  );
  return lines
    .filter((line, i) => !drop.has(i) && line.amount > 0)
    .map(({ kind, amount, from, to, label, source }) => ({
      kind,
      amount,
      from,
      to,
      label,
      source,
    }));
}

const COLUMN_TOLERANCE = 0.01;
const SIDE_COLUMN_FROM = 0.4;
const SIDE_COLUMN_CELLS = 6;
const SIDE_COLUMN_LETTERS = 20;
const SIDE_COLUMN_AMOUNTS = 0.25;

type Cell = OcrLine & { readonly bbox: OcrBox };

function partOfBill(cell: Cell, cells: readonly Cell[]): boolean {
  if (rangeIn(cell.text) !== null) return true;
  const box = cell.bbox;
  const middle = (box.y0 + box.y1) / 2;
  return cells.some((other) => {
    const o = other.bbox;
    return o.x0 > box.x1 && middle >= o.y0 && middle <= o.y1 && amountsIn(other.text).length > 0;
  });
}

/**
 * The rows of a bill page as text, from the cells of its text layer or OCR (each cell a line with a
 * box).
 */
export function billRows(page: OcrPage): string[] {
  const lines = page.lines.slice(0, PDF_PAGE_MAX_CELLS);
  const cells = lines.flatMap((l) =>
    l.bbox === null || l.bbox === undefined || l.text.trim() === '' ? [] : [{ ...l, bbox: l.bbox }],
  );
  if (cells.length !== lines.length || page.width === undefined || page.width <= 0) {
    return lines.map((l) => l.text);
  }
  const width = page.width;
  const step = Math.max(1, width * COLUMN_TOLERANCE);
  const starts = new Map<number, Cell[]>();
  for (const cell of cells) {
    const key = Math.round(cell.bbox.x0 / step);
    const list = starts.get(key) ?? [];
    list.push(cell);
    starts.set(key, list);
  }
  const side = new Set<Cell>();
  for (const [key, list] of starts) {
    if (key * step < width * SIDE_COLUMN_FROM || list.length < SIDE_COLUMN_CELLS) continue;
    const withAmount = list.filter((c) => amountsIn(c.text).length > 0).length;
    const letters = list.reduce((sum, c) => sum + c.text.trim().length, 0) / list.length;
    if (withAmount <= list.length * SIDE_COLUMN_AMOUNTS && letters >= SIDE_COLUMN_LETTERS) {
      for (const cell of list) if (!partOfBill(cell, cells)) side.add(cell);
    }
  }
  const kept = cells.filter((c) => !side.has(c));
  const rows: { top: number; bottom: number; cells: Cell[] }[] = [];
  for (const cell of [...kept].sort((a, b) => a.bbox.y0 - b.bbox.y0)) {
    const box = cell.bbox;
    const middle = (box.y0 + box.y1) / 2;
    const row = rows.find((r) => middle >= r.top && middle <= r.bottom);
    if (row === undefined) rows.push({ top: box.y0, bottom: box.y1, cells: [cell] });
    else row.cells.push(cell);
  }
  return rows.map((r) =>
    r.cells
      .sort((a, b) => a.bbox.x0 - b.bbox.x0)
      .map((c) => c.text.trim())
      .join('   '),
  );
}
