import { at } from '../lookup';
import { MAX_TITLE_LENGTH } from '@balance/schema';
import { convertMinor } from '../fx';
import { cleanLabel, type MemberNoun } from './common';
import type { BuiltRow, PlanIssues, SourceRow } from './events';
import { issue, type SkipReason, type WarningCode } from './issues';
import type { PlannedMember, SkippedRow, SplitwiseImportOptions } from './plan';

/**
 * The row half of every importer (F13): each source reads its rows into one `RowShape`, and
 * `planRows` turns the shapes into payments, expenses, or skips with the same rules and warnings.
 * What differs between sources is data: the texts and columns in `SourceTexts`.
 */

/** Paid and owed amounts by member index, signed: every non-zero value has the amount's sign. */
export interface RowLines {
  readonly amount: number;
  readonly paid: readonly number[];
  readonly owed: readonly number[];
  /** True when the file's amounts did not add up and the importer fixed them. */
  readonly adjusted: boolean;
}

/** A transfer between two member indexes. `amount` is above 0. */
interface RowTransfer {
  readonly from: number;
  readonly to: number;
  readonly amount: number;
  /** True when the row's stated amount differs from the amount that is used. */
  readonly adjusted: boolean;
}

/** One source row, read the same way for every importer. */
export interface RowShape {
  /**
   * Only on payment rows: the transfer, or null when the row is not between two people (it is
   * then imported as an expense).
   */
  readonly transfer?: RowTransfer | null;
  /** The row as an expense, or why it changes no balance. */
  readonly expense: RowLines | SkipReason;
}

/** What a source calls things: the warning texts and title field of its rows. */
export interface SourceTexts {
  readonly noun: MemberNoun;
  /** The title field (`description` or `purpose`) and the title when it cannot be used. */
  readonly field: string;
  readonly fallback: string;
  readonly notBetweenTwo: string;
  readonly amountDiffers: string;
  /** The warning for expense lines that were fixed, without its line. */
  readonly linesAdjusted: { readonly code: WarningCode; readonly text: string };
}

/** A source's texts plus the per-file parts that `planRows` reads. */
export interface RowSource<R extends SourceRow> extends SourceTexts {
  readonly width: number;
  readonly titleColumn: number | null;
  readonly adjustedColumn: number | null;
  readonly read: (row: R) => RowShape | SkipReason;
  /** The file's own balance change of each member index for a row, for the balance check. */
  readonly nets: (row: R) => readonly (number | bigint)[];
  readonly title: (row: R) => string;
  readonly rateOf: (row: R) => string | undefined;
}

/** Adds `values` to the sums of `currency`, one sum for each member index. */
function addTo(
  map: Map<string, bigint[]>,
  currency: string,
  values: readonly (number | bigint)[],
): void {
  let sums = map.get(currency);
  if (sums === undefined) {
    sums = values.map(() => 0n);
    map.set(currency, sums);
  }
  values.forEach((v, i) => {
    sums[i] = at(sums, i) + BigInt(v);
  });
}

/** True when a foreign amount converts to less than one base minor unit (a settlement needs 1). */
function belowOneMinorUnit(
  amount: number,
  rate: string | undefined,
  currency: string,
  base: string,
): boolean {
  if (currency === base || rate === undefined) return false;
  try {
    return convertMinor(amount, rate, currency, base) < 1;
  } catch {
    return false;
  }
}

interface RowContext<R extends SourceRow> {
  readonly source: RowSource<R>;
  readonly options: SplitwiseImportOptions;
  readonly out: PlanIssues;
}

const warn = (
  ctx: { readonly out: PlanIssues },
  code: WarningCode,
  text: string,
  line: number,
  column: number | null = null,
): void => {
  ctx.out.warnings.push(issue(code, text, line, column));
};

/** The title of an expense row, with a warning when the source text was replaced or shortened. */
function rowTitle<R extends SourceRow>(ctx: RowContext<R>, row: R): string {
  const { field, titleColumn: column } = ctx.source;
  const title = cleanLabel(ctx.source.title(row), MAX_TITLE_LENGTH);
  if (title === null && column !== null) {
    const text = `A ${field} could not be used as a title and was replaced`;
    warn(ctx, 'TITLE_REPLACED', text, row.line, column);
  } else if (title?.shortened === true) {
    const text = `A ${field} was shortened to the title length limit`;
    warn(ctx, 'TITLE_SHORTENED', text, row.line, column);
  }
  return title?.text ?? ctx.source.fallback;
}

/** A transfer as a payment. Null when it is imported as an expense (with a warning). */
function paymentBuilt<R extends SourceRow>(
  ctx: RowContext<R>,
  row: R,
  t: RowTransfer | null,
): BuiltRow<R> | null {
  const { source } = ctx;
  if (t === null) {
    warn(ctx, 'PAYMENT_AS_EXPENSE', source.notBetweenTwo, row.line);
    return null;
  }
  if (belowOneMinorUnit(t.amount, source.rateOf(row), row.currency, ctx.options.baseCurrency)) {
    const text =
      'A payment is worth less than one minor unit at the given rate; it is imported as an expense';
    warn(ctx, 'PAYMENT_TOO_SMALL', text, row.line);
    return null;
  }
  if (t.adjusted) warn(ctx, 'PAYMENT_AMOUNT_DIFFERS', source.amountDiffers, row.line);
  const delta = new Array<number>(source.width).fill(0);
  delta[t.from] = t.amount;
  delta[t.to] = -t.amount;
  return { row, entityId: ctx.options.nextId(), delta, transfer: t };
}

function expenseBuilt<R extends SourceRow>(
  ctx: RowContext<R>,
  row: R,
  lines: RowLines,
): BuiltRow<R> {
  const { linesAdjusted } = ctx.source;
  if (lines.adjusted) {
    warn(ctx, linesAdjusted.code, linesAdjusted.text, row.line, ctx.source.adjustedColumn);
  }
  const title = rowTitle(ctx, row);
  const { amount, paid, owed } = lines;
  const delta = paid.map((p, i) => p - at(owed, i));
  return { row, entityId: ctx.options.nextId(), delta, expense: { amount, paid, owed, title } };
}

/** One row as a payment, an expense, or the reason it is skipped. */
function rowBuilt<R extends SourceRow>(ctx: RowContext<R>, row: R): BuiltRow<R> | SkipReason {
  const shape = ctx.source.read(row);
  if (typeof shape === 'string') return shape;
  const payment = shape.transfer === undefined ? null : paymentBuilt(ctx, row, shape.transfer);
  if (payment !== null) return payment;
  return typeof shape.expense === 'string' ? shape.expense : expenseBuilt(ctx, row, shape.expense);
}

/** A skipped member must have no amounts in a planned row. */
function skippedMemberBlockers<R extends SourceRow>(
  ctx: RowContext<R>,
  members: readonly PlannedMember[],
  item: BuiltRow<R>,
): void {
  const text =
    ctx.source.noun === 'column'
      ? 'A skipped member column has amounts'
      : 'A skipped member has amounts';
  item.delta.forEach((d, i) => {
    const touched =
      d !== 0 || (item.expense?.paid[i] ?? 0) !== 0 || (item.expense?.owed[i] ?? 0) !== 0;
    if (touched && members[i]?.action === 'skip') {
      const column = members[i]?.column ?? null;
      ctx.out.blockers.push(issue('SKIPPED_MEMBER_HAS_AMOUNTS', text, item.row.line, column));
    }
  });
}

/** The rows of a plan, with the balances the file states and the balances they import. */
export interface PlannedRows<R extends SourceRow> {
  readonly built: BuiltRow<R>[];
  readonly skipped: SkippedRow[];
  /** Balance change of each member index per currency, as the file states it. */
  readonly expected: Map<string, bigint[]>;
  /** The same, from the planned items. */
  readonly imported: Map<string, bigint[]>;
  readonly rowCounts: Map<string, number>;
}

/**
 * Plans the rows of a file in file order. A payment row becomes a payment when it is a clean
 * transfer worth at least one base minor unit, else an expense; a row that changes no balance is
 * skipped with its reason. Takes one ID from `nextId` for each built row, in file order.
 */
export function planRows<R extends SourceRow>(
  rows: readonly R[],
  source: RowSource<R>,
  members: readonly PlannedMember[],
  options: SplitwiseImportOptions,
  out: PlanIssues,
): PlannedRows<R> {
  const ctx: RowContext<R> = { source, options, out };
  const planned: PlannedRows<R> = {
    built: [],
    skipped: [],
    expected: new Map(),
    imported: new Map(),
    rowCounts: new Map(),
  };
  for (const row of rows) {
    addTo(planned.expected, row.currency, source.nets(row));
    planned.rowCounts.set(row.currency, (planned.rowCounts.get(row.currency) ?? 0) + 1);
    const item = rowBuilt(ctx, row);
    if (typeof item === 'string') {
      planned.skipped.push({ line: row.line, reason: item });
      continue;
    }
    skippedMemberBlockers(ctx, members, item);
    addTo(planned.imported, row.currency, item.delta);
    planned.built.push(item);
  }
  return planned;
}
