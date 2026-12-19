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
 * The bill reader (16 Dec): the text of a supplier's bill (a PDF's text layer, or OCR lines of a
 * photo) as charge and credit lines with the dates they cover, for `spreadBill` in core. Any
 * supplier, UK English bills first: energy, water, broadband, council tax.
 *
 * What a bill line is, read line by line in page order:
 *   - An amount line ends with a money amount (`£12.32`, `-£3.00`, `£1.95 credit`). When a line
 *     shows two amounts (a list price, then the price paid), the last one counts.
 *   - Its dates: a date range on the line (`26th March 2026 - 25th April 2026`, `21/09/2023 -
 *     20/10/2023`, `5 Jun 2026 to 15 Nov 2026`), else a range on the line just above with no
 *     amount of its own, else the bill's period (the first range of the bill). One date on the
 *     line and no range makes it a one day line (a credit on a date). A date with no year takes
 *     the year that puts it nearest the bill's earliest full date.
 *   - Credit or charge: credit words (credit, refund, reversed, discount, rebate, gesture,
 *     compensation), a minus sign, or a credits heading (`We have credited you`) make a credit;
 *     anything else under a charges heading, or with no heading, is a charge.
 *   - Totals, balances and payments are not bill lines: the total is kept to check the lines,
 *     payments (Direct Debits taken, with their dates) are kept for the supplier balance.
 *   - Discounts a bill already took off a line (`£52.00 £28.00`, then `discount -£3.00` and
 *     `discount -£21.00`) are shown, not charged again: they are left out when they add up to the
 *     gap between the line's two amounts.
 *
 * The reading is the boundary of the bill path: every date it gives is a calendar date in the
 * schema's years and every amount a minor amount the schema takes (review IP-4). A date that is
 * not one (`31/02/2024`, `01/01/1990`) is not read, an amount with too many digits is not read,
 * and a line that still ends up with a date or amount out of range is left out.
 *
 * Pure.
 */

export interface BillReadingLine extends BillLine {
  /** The words of the line, for the check screen. */
  readonly label: string;
  /** Index of the text line it came from. */
  readonly source: number;
}

export interface BillPayment {
  /** Day the payment was taken, when the bill says. */
  readonly on: string | null;
  /** Minor units; negative for money the supplier sent back (a refund). */
  readonly amount: number;
}

export interface BillReading {
  /** The bill's own period, the first date range on it. */
  readonly period: { readonly from: string; readonly to: string } | null;
  readonly lines: readonly BillReadingLine[];
  readonly payments: readonly BillPayment[];
  /** The bill's total of charges, when it prints one. */
  readonly total: number | null;
  /** Whether the lines add up to the total: `none` when the bill prints no total. */
  readonly check: 'adds-up' | 'differs' | 'none';
}

/**
 * Caps on what one bill reads: far above a real bill (12 pages of some 100 rows), so a crafted
 * file can not make the reader run for minutes. Lines past the cap are not read; a longer line
 * is cut.
 */
const BILL_MAX_LINES = 5_000;
const BILL_MAX_LINE_LENGTH = 1_000;
/**
 * Cells (text lines) of one PDF page that are put into rows: `billRows`, and the whole lines of a
 * PDF attachment's magnifier. Rows are joined by comparing cells pairwise, so the cap keeps that
 * work small; a real page has a few hundred.
 */
export const PDF_PAGE_MAX_CELLS = 2_000;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const NAMED = String.raw`(\d{1,2})(?:st|nd|rd|th)?[\s-]+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:,?[\s-]+(\d{4}))?`;
const NUMERIC = String.raw`(\d{1,2})[/.](\d{1,2})[/.](\d{4}|\d{2})`;
const DATE = new RegExp(`${NAMED}|${NUMERIC}`, 'gi');
const RANGE_GAP = /^\s*(?:-|–|—|to|until)\s*$/i;
/** Gaps around the sign and £ are bounded, so a long run of spaces can not make it slow. */
const AMOUNT =
  /(?:([-−+]) {0,3})?£ ?(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})(?!\d)(?: {0,3}(cr\b|credit\b|debit\b))?/gi;

/** `credit` and up to 3 spaces right before an amount: 10 characters hold it and one before. */
const CREDIT_BEFORE = /\bcredit {0,3}$/i;

const BALANCE =
  /\b(previous balance|new balance|balance from|balance brought forward|account balance|current balance|balance (was|is))\b|^\s*balance(?=\s{2,}|:|$)/i;
const TOTAL =
  /\b(total charges?|total charge for this bill|total bill( statement)?|charges this bill|bill total|annual charge|total)\b/i;
const NOT_A_LINE =
  /\b(balance|brought forward|carried forward|amount due|to pay|you have paid|payments? (made|received|taken)|one off payment|paid|direct debit|thank you|instal?ments?)\b/i;
const PAYMENT_WORDS =
  /\b(direct debit|payments? (made|received|taken)|one off payment|collection)\b/i;
/** Money the supplier sent back: a payment the other way, not a credit on the bill. */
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

/**
 * A day of a month that has it, in the schema's years when the year is known. With no year, the
 * 29th of February is kept (a leap year may hold it); `bounded` drops it later if not.
 */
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

/** The first date range on a line: two dates with only a dash, `to` or `until` between. */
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

/** Day number of a date, for distances between dates. */
function dayOf(year: number, month: number, day: number): number {
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

/**
 * A range with its years filled in: its own years, else the years that put it nearest the bill's
 * other full dates (`anchor`, a day number). A range across New Year gets two years.
 */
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
  /** Marked `debit`: owed to the supplier, on a balance line. */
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

/**
 * The line up to the end of its last amount. Text after it is another column of the page (a
 * side note), not part of the line. A line with no amount is kept whole.
 */
function upToLastAmount(text: string): string {
  let end = -1;
  for (const m of text.matchAll(AMOUNT)) end = m.index + m[0].length;
  return end < 0 ? text : text.slice(0, end);
}

/** Words of a line without its dates and amounts, for the check screen. */
function labelOf(text: string): string {
  return text
    .replace(DATE, ' ')
    .replace(AMOUNT, ' ')
    .replace(/\s+/g, ' ')
    .replace(/ (?:-|–|—|to|until) /gi, ' ')
    .trim();
}

/**
 * The earliest of the bill's full dates, as a day number: for dates with no year. A bill's own
 * dates (its date, its period) come before the far ones it mentions (an offer's end).
 */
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

/** The year of a one day date with no year: the year that puts it nearest the anchor. */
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

/** Longest line read as a heading: longer lines without an amount are prose. */
const HEADING_MAX = 40;

interface Section {
  kind: 'charge' | 'credit' | 'payments' | 'refunds' | null;
}

/** A heading line (no amount) moves the reader into a charges, credits or payments part. */
function headingKind(text: string): Section['kind'] | undefined {
  if (text.trim().length > HEADING_MAX) return undefined;
  if (REFUNDS_HEADING.test(text)) return 'refunds';
  if (CREDITS_HEADING.test(text)) return 'credit';
  if (CHARGES_HEADING.test(text)) return 'charge';
  if (PAYMENTS_HEADING.test(text)) return 'payments';
  return undefined;
}

/** A total or a balance the bill prints: where a group of lines can be checked. */
interface Anchor {
  /** Index in the candidate lines where it stands: lines before it are in its group. */
  readonly at: number;
  readonly kind: 'total' | 'balance';
  /** Signed: a balance in debit (owed) is negative when the bill writes it so. */
  readonly amount: number;
}

/** A payment by where it stands among the candidate lines. */
type PaidAt = { readonly at: number; readonly amount: number };

type Candidate = BillReadingLine & { list: number | null };

type Range = { from: string; to: string };

/** What the reader carries from one text line to the next. */
interface ReadState {
  readonly anchor: number | null;
  readonly period: Range | null;
  readonly lines: Candidate[];
  readonly anchors: Anchor[];
  readonly payments: BillPayment[];
  /** Payments by where they stand among the candidate lines, for the balance check. */
  readonly paidAt: PaidAt[];
  section: Section['kind'];
  /** A range on a line with no amount, for the line below. */
  pending: Range | null;
  /** Words of a line with no amount just above, when the amount line below has none. */
  pendingLabel: string;
}

/** The first range the bill prints: its period. */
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

/**
 * The reading with only what the schema takes: a line whose dates or amount are out of range is
 * left out, a period or a payment day out of range is unknown. A year guessed for a date with
 * none can still give one (the 29th of February of a year that has none).
 */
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

/** A line with no amount: a heading, a period for the line above or below, or a label. */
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

/** A balance or a total: kept to check the lines against. */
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

/** A payment, a refund or another line of money moving: not a charge or a credit. */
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

/** A line's own range, else the one above, else the bill's period; one day on its own wins. */
function lineDates(state: ReadState, range: Range | null, days: readonly Day[]): Range | null {
  const day = days[0];
  if (range === null && days.length === 1 && day !== undefined) {
    const y = yearNear(day, state.anchor);
    if (y !== null) return { from: iso(y, day.month, day.day), to: iso(y, day.month, day.day) };
  }
  return range ?? state.period ?? dayOfBill(state.anchor);
}

/** With no period on the bill at all, lines fall on the bill's earliest date. */
function dayOfBill(anchor: number | null): { from: string; to: string } | null {
  if (anchor === null) return null;
  const d = new Date(anchor * 86_400_000);
  const day = iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  return { from: day, to: day };
}

/**
 * The first group of lines that the bill's own figures check: lines between two anchors (or from
 * the start) that add up to a total after them, or that move the balance before them to the
 * balance after them. A bill often prints a summary, then the same charges again in detail: the
 * first group that checks is read, and the rest is not counted twice. Null when none checks.
 */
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

/** A positive amount counts; a line of nothing (or less) is left out of the sums. */
function counted(amount: number): number {
  return amount > 0 ? amount : 0;
}

/**
 * The sums of the group `lines[start, end)` as `start` moves up one line at a time, so trying
 * every start before an anchor costs one pass, not one pass for each start. The sums are those
 * of the group after `dropShownDiscounts`: a line with a list price drops the credits right
 * after it (inside the group) that add up to its gap, so they stop counting when it joins.
 */
class GroupSums {
  charges = 0;
  credits = 0;
  hasCharge = false;
  hasCredit = false;
  /** The first line of the group so far: the group is `lines[start, end)`. */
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

  /** Grows the group up to `lines[start]`. */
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
    if (line.list === null) return;
    const gap = line.list - line.amount;
    let sum = 0;
    let dropped = 0;
    for (let j = this.start + 1; j < this.end; j += 1) {
      const next = this.lines[j];
      if (next?.kind !== 'credit') break;
      sum += next.amount;
      dropped += counted(next.amount);
      if (sum >= gap) break;
    }
    if (sum === gap && gap > 0) this.credits -= dropped;
  }
}

/** Items of a list in line order (by `at`), taken from its end as a start moves up. */
class TakenFromEnd<T extends { readonly at: number }> {
  private next: number;

  constructor(private readonly list: readonly T[]) {
    this.next = list.length - 1;
  }

  /** The items not taken yet that stand at or after line `start`, last first. */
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

/** The highest anchor position before `end`, or 0. */
function floorOf(anchors: readonly Anchor[], end: Anchor): number {
  let floor = 0;
  for (const a of anchors) if (a.at < end.at && a.at > floor) floor = a.at;
  return floor;
}

/**
 * The fewest lines right before a total that add up to it (its charges, before or after the
 * credits), back to the anchor before it. Lines further up are other parts of the page: a
 * header that repeats an amount, last bill's figures.
 */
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

/**
 * Lines between two balances that move the first to the second, with the payments between them
 * the other way. The first bill of an account has no balance before it: it starts from nothing.
 * Some bills print the balance brought forward after their charges, so the balance it starts
 * from can stand anywhere in the group. Lines that cancel out still count when they hold both a
 * charge and a credit (a bill paid off by a credit).
 *
 * The starts are tried from the nearest up, and the sums, the payments and the balances the
 * group can start from grow with each start (anchors and payments come in line order), so one
 * balance costs one pass over the lines, the anchors and the payments.
 */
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
  /** How far each balance printed in the group is from `end`. */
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

/**
 * Leaves out discount lines a bill already took off the line above them: the credits right after
 * a line with a list price and a price paid, when they add up to the gap between the two. Lines
 * of nothing (a free extra, a £0.00 call plan) are left out too.
 */
function dropShownDiscounts(lines: readonly Candidate[]): BillReadingLine[] {
  const drop = new Set<number>();
  lines.forEach((line, i) => {
    if (line.list === null || line.kind !== 'charge') return;
    const gap = line.list - line.amount;
    let sum = 0;
    const run: number[] = [];
    for (let j = i + 1; j < lines.length; j += 1) {
      const next = at(lines, j);
      if (next.kind !== 'credit') break;
      sum += next.amount;
      run.push(j);
      if (sum >= gap) break;
    }
    if (sum === gap && gap > 0) for (const j of run) drop.add(j);
  });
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

/** Share of the page width a column start may differ by and still be the same column. */
const COLUMN_TOLERANCE = 0.01;
/** A side column starts right of this share of the page width. */
const SIDE_COLUMN_FROM = 0.4;
/** Fewest cells that start at one x for it to be a column. */
const SIDE_COLUMN_CELLS = 6;
/** Fewest letters a side column's cells have on average: prose, not a column of labels. */
const SIDE_COLUMN_LETTERS = 20;
/** Most share of a side column's cells that hold an amount: more is an amount column. */
const SIDE_COLUMN_AMOUNTS = 0.25;

/** A text cell of a bill page, with its box. */
type Cell = OcrLine & { readonly bbox: OcrBox };

/**
 * A cell of a side column that still belongs to the bill: it names a period, or labels an amount
 * further right on its row (a bill laid out in two columns, `Standing charge   =   £21.41`).
 */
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
 * The rows of a bill page as text, from the cells of its text layer or OCR (each cell a line with
 * a box). Bills often print a side column of prose beside the bill (tips, tariff notes, adverts),
 * with amounts of its own (`You could save £61.15 a year`). Cells right of the middle of the page
 * that start at one x, are long (prose, not labels) and seldom hold an amount are that side
 * column, and are left out, unless they name a period or label an amount on their row. The other cells are put into rows by their height on the page, left to right.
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
