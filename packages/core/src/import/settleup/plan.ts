import { ClientEvent, MAX_TITLE_LENGTH, type ExpenseCreatedPayload } from '@balance/schema';
import { convertMinor } from '../../fx/convert';
import { convertExpenseLines } from '../../fx/lines';
import { SAME_CURRENCY_RATE } from '../../fx/limits';
import { normalizeRate } from '../../fx/rate';
import { compareMemberIds } from '../../money/allocate';
import { validateExpenseInvariants, validateSettlementRate } from '../../projection/invariants';
import {
  chooseSplit,
  cleanLabel,
  hasOwn,
  planMembers,
  validImportContext,
  type MemberLine,
} from '../common';
import {
  issue,
  type BlockerCode,
  type ImportIssue,
  type SkipReason,
  type WarningCode,
} from '../issues';
import {
  IMPORT_EVENT_SCHEMA_VERSION,
  type CurrencyCheck,
  type ImportCounts,
  type ImportPlan,
  type MemberBalanceCheck,
  type PlannedRow,
  type SkippedRow,
  type SplitwiseImportOptions,
} from '../plan';
import { settleUpCategoryEntityId } from './categories';
import { settleUpRowLines, settleUpRowNets } from './lines';
import type { SettleUpFile, SettleUpRow } from './parse';
import { requiredSettleUpRates, resolveFileRates } from './rates';

/** Title of an imported expense whose purpose cannot be used as a title. */
export const SETTLEUP_FALLBACK_TITLE = 'Settle Up expense';

/**
 * Inputs of `planSettleUpImport`: the Splitwise options, with these meanings for Settle Up.
 * `mapping` has one entry for each member of `file.members` (the union of names). `rates` holds
 * manual rates (base units for 1 unit); a manual rate for a currency wins over the file's rates
 * for every row in that currency.
 */
export interface SettleUpImportOptions extends SplitwiseImportOptions {
  /** Use the file's own exchange rates where they are valid (default true). */
  readonly useFileRates?: boolean;
}

interface Built {
  readonly row: SettleUpRow;
  readonly entityId: string;
  /** Balance change of each member index, in row currency. */
  readonly delta: readonly number[];
  readonly expense?: {
    readonly amount: number;
    readonly paid: readonly number[];
    readonly owed: readonly number[];
    readonly title: string;
  };
  readonly transfer?: { readonly from: number; readonly to: number; readonly amount: number };
}

function addTo(map: Map<string, bigint[]>, currency: string, values: readonly (number | bigint)[]) {
  let sums = map.get(currency);
  if (sums === undefined) {
    sums = values.map(() => 0n);
    map.set(currency, sums);
  }
  values.forEach((v, i) => {
    sums[i] = (sums[i] as bigint) + BigInt(v);
  });
}

/**
 * Builds the import plan of a parsed Settle Up file (F13, 04 Algorithms section 11). Same
 * `ImportPlan` as `planSplitwiseImport`, so the wizard previews and pushes either one.
 *
 * - Members: the union of names, created, mapped, or skipped (`mapping`).
 * - Expense rows: payers and owed amounts come straight from the file (`settleUpRowLines`);
 *   equal split when our equal split gives the same shares, else exact.
 * - Transfer rows: one payer and one receiver become `settlement.created`; other shapes become
 *   an expense with a warning.
 * - Income rows: a negative expense (section 2.6), so the receiver's balance goes down.
 * - Currencies: base rows have rate 1; other rows use a manual rate for the currency, else the
 *   file's own rate for the row (`resolveFileRates`), always with `rate_source: manual`.
 * - Balance check: for each currency and member, the balance change of the planned events must
 *   equal the nets computed straight from the rows (`settleUpRowNets`), before and after the
 *   events are built.
 * Receipt links are never fetched or stored. Pure and deterministic for a given `nextId`
 * sequence. Never throws on bad input.
 */
export function planSettleUpImport(file: SettleUpFile, options: SettleUpImportOptions): ImportPlan {
  const blockers: ImportIssue<BlockerCode>[] = [];
  const warnings: ImportIssue<WarningCode>[] = [];
  const base = options.baseCurrency;
  const batchId = options.nextId();
  const useFileRates = options.useFileRates ?? true;

  if (!validImportContext(options)) {
    blockers.push(
      issue('OPTIONS_INVALID', 'The group, author, device, time, or file hash is not valid'),
    );
  }
  for (const e of file.rowErrors) {
    blockers.push(issue('ROW_ERROR', `A row could not be read: ${e.message}`, e.line, e.column));
  }
  for (const column of file.ignoredColumns) {
    warnings.push(issue('COLUMN_IGNORED', 'A column is not known and is ignored', null, column));
  }
  const receipts = file.rows.filter((r) => r.hasReceipt).length;
  if (receipts > 0) {
    warnings.push(
      issue(
        'RECEIPTS_NOT_IMPORTED',
        `${receipts} rows have a receipt link. Links are not opened and not imported`,
        null,
        file.columns.receipt ?? null,
      ),
    );
  }

  // Members.
  const planned = planMembers(file.members, options.mapping, options.existingMembers, () =>
    options.nextId(),
  );
  const members = planned.members;
  blockers.push(...planned.blockers);
  warnings.push(...planned.warnings);

  // Rates.
  const fileRates = resolveFileRates(file, base, useFileRates);
  const fileCurrencies = new Set(file.rows.map((r) => r.currency));
  if (useFileRates && !fileRates.usable && file.rows.some((r) => r.exchangeRate !== null)) {
    warnings.push(
      issue(
        'FILE_RATES_IGNORED',
        'The rates in the file are for another main currency than the group currency, so they are not used',
      ),
    );
  }
  for (const line of fileRates.invalidLines) {
    warnings.push(
      issue('FILE_RATE_INVALID', 'An exchange rate in the file is not a usable rate', line),
    );
  }
  for (const line of fileRates.convertedDiffers) {
    warnings.push(
      issue(
        'RATE_CONVERTED_DIFFERS',
        'The converted amount in the file does not match its exchange rate; the rate is used',
        line,
      ),
    );
  }
  const manual = new Map<string, string>();
  for (const code of [...fileCurrencies].sort()) {
    if (code === base || !hasOwn(options.rates, code)) continue;
    try {
      manual.set(code, normalizeRate(options.rates[code] as string));
    } catch {
      blockers.push(issue('RATE_INVALID', `The rate for ${code} is not a usable decimal rate`));
    }
  }
  for (const code of requiredSettleUpRates(file, base, useFileRates)) {
    if (!hasOwn(options.rates, code)) {
      blockers.push(issue('RATE_MISSING', `Rows in ${code} need a rate to the group currency`));
    }
  }
  const rateOf = (row: SettleUpRow): string | undefined =>
    row.currency === base
      ? SAME_CURRENCY_RATE
      : (manual.get(row.currency) ?? fileRates.byLine.get(row.line));

  const worthLessThanOneUnit = (amount: number, row: SettleUpRow): boolean => {
    const rate = rateOf(row);
    if (row.currency === base || rate === undefined) return false;
    try {
      return convertMinor(amount, rate, row.currency, base) < 1;
    } catch {
      return false;
    }
  };

  // Rows.
  const width = file.members.length;
  const built: Built[] = [];
  const skipped: SkippedRow[] = [];
  const expected = new Map<string, bigint[]>();
  const imported = new Map<string, bigint[]>();
  const rowCounts = new Map<string, number>();
  const purposeColumn = file.columns.purpose ?? null;
  const skip = (line: number, reason: SkipReason) => skipped.push({ line, reason });

  for (const row of file.rows) {
    addTo(expected, row.currency, settleUpRowNets(row, width));
    rowCounts.set(row.currency, (rowCounts.get(row.currency) ?? 0) + 1);
    const lines = settleUpRowLines(row);
    if (lines.total === 0) {
      skip(row.line, 'ZERO_COST');
      continue;
    }
    const sign = row.type === 'income' && lines.total > 0 ? -1 : 1;
    const paid = new Array<number>(width).fill(0);
    const owed = new Array<number>(width).fill(0);
    for (const p of lines.paid) paid[p.member] = (paid[p.member] as number) + sign * p.amount;
    for (const o of lines.owed) owed[o.member] = (owed[o.member] as number) + sign * o.amount;
    const delta = paid.map((p, i) => p - (owed[i] as number));
    const amount = sign * lines.total;

    let item: Built | null = null;
    if (row.type === 'transfer') {
      const oneToOne = row.payers.length === 1 && row.participants.length === 1;
      const payer = row.payers[0] as number;
      const receiver = row.participants[0] as number;
      if (oneToOne && payer === receiver) {
        skip(row.line, 'ZERO_NET');
        continue;
      }
      const t = oneToOne
        ? amount > 0
          ? { from: payer, to: receiver, amount }
          : { from: receiver, to: payer, amount: -amount }
        : null;
      if (t === null) {
        warnings.push(
          issue(
            'PAYMENT_AS_EXPENSE',
            'A transfer is not between two people; it is imported as an expense',
            row.line,
          ),
        );
      } else if (worthLessThanOneUnit(t.amount, row)) {
        warnings.push(
          issue(
            'PAYMENT_TOO_SMALL',
            'A payment is worth less than one minor unit at the given rate; it is imported as an expense',
            row.line,
          ),
        );
      } else {
        if (lines.adjusted) {
          warnings.push(
            issue(
              'PAYMENT_AMOUNT_DIFFERS',
              'A transfer split amount differs from its amount; the amount is used',
              row.line,
            ),
          );
        }
        item = { row, entityId: options.nextId(), delta, transfer: t };
      }
    }
    if (item === null) {
      if (lines.adjusted) {
        warnings.push(
          issue(
            'SPLIT_ADJUSTED',
            'The split amounts of a row do not add up to its amount; they were scaled to the amount',
            row.line,
            file.columns.splitAmounts ?? null,
          ),
        );
      }
      const title = cleanLabel(row.purpose, MAX_TITLE_LENGTH);
      if (title === null && purposeColumn !== null) {
        warnings.push(
          issue(
            'TITLE_REPLACED',
            'A purpose could not be used as a title and was replaced',
            row.line,
            purposeColumn,
          ),
        );
      } else if (title?.shortened === true) {
        warnings.push(
          issue(
            'TITLE_SHORTENED',
            'A purpose was shortened to the title length limit',
            row.line,
            purposeColumn,
          ),
        );
      }
      item = {
        row,
        entityId: options.nextId(),
        delta,
        expense: { amount, paid, owed, title: title?.text ?? SETTLEUP_FALLBACK_TITLE },
      };
    }
    for (let i = 0; i < width; i++) {
      const touched = paid[i] !== 0 || owed[i] !== 0;
      if (touched && members[i]?.action === 'skip') {
        blockers.push(
          issue(
            'SKIPPED_MEMBER_HAS_AMOUNTS',
            'A skipped member has amounts',
            row.line,
            members[i]?.column ?? null,
          ),
        );
      }
    }
    addTo(imported, row.currency, item.delta);
    built.push(item);
  }

  // Balance tables.
  /** Rate shown for a currency: 1, the manual rate, the first file rate, or null if missing. */
  const required = new Set(requiredSettleUpRates(file, base, useFileRates));
  const currencyRate = (code: string): string | null => {
    if (code === base) return SAME_CURRENCY_RATE;
    const typed = manual.get(code);
    if (typed !== undefined) return typed;
    if (required.has(code)) return null;
    const seen = new Set<string>();
    let first: string | null = null;
    for (const row of file.rows) {
      const r = row.currency === code ? fileRates.byLine.get(row.line) : undefined;
      if (r === undefined) continue;
      first ??= r;
      seen.add(r);
    }
    if (seen.size > 1) {
      warnings.push(issue('RATES_VARY_BY_ROW', `Rows in ${code} use the file rate of each row`));
    }
    return first;
  };
  const codes = [...rowCounts.keys()].sort();
  const currencies: CurrencyCheck[] = codes.map((code) => {
    const rate = currencyRate(code);
    const want = expected.get(code);
    const got = imported.get(code);
    const checks = file.members.map((m): MemberBalanceCheck => {
      const columnSum = Number(want?.[m.index] ?? 0n);
      const value = Number(got?.[m.index] ?? 0n);
      if (value !== columnSum) {
        blockers.push(
          issue(
            'BALANCE_MISMATCH',
            `The imported ${code} balance of a member differs from the file`,
            null,
            m.column,
          ),
        );
      }
      return {
        index: m.index,
        name: m.name,
        memberId: members[m.index]?.memberId ?? null,
        totalRow: null,
        columnSum,
        imported: value,
        matches: value === columnSum,
      };
    });
    return {
      currency: code,
      isBase: code === base,
      rate,
      rowCount: rowCounts.get(code) ?? 0,
      totalRowPresent: false,
      members: checks,
      matches: checks.every((c) => c.matches),
    };
  });

  if (built.length === 0 && !members.some((m) => m.action === 'create')) {
    blockers.push(issue('NOTHING_TO_IMPORT', 'The file has no rows or members to import'));
  }

  const dates = file.rows.map((r) => r.date).sort();
  const dateRange =
    dates.length === 0 ? null : { from: dates[0] as string, to: dates[dates.length - 1] as string };

  const rows: PlannedRow[] = built.map((b) => ({
    line: b.row.line,
    kind: b.transfer !== undefined ? 'settlement' : 'expense',
    entityId: b.entityId,
    date: b.row.date,
    currency: b.row.currency,
    amount: b.transfer?.amount ?? b.expense?.amount ?? 0,
    split: null,
  }));

  const counts = (events: number): ImportCounts => ({
    rows: file.rows.length,
    expenses: built.filter((b) => b.expense !== undefined).length,
    settlements: built.filter((b) => b.transfer !== undefined).length,
    skipped: skipped.length,
    rowErrors: file.rowErrors.length,
    membersCreated: members.filter((m) => m.action === 'create').length,
    membersMapped: members.filter((m) => m.action === 'map').length,
    membersSkipped: members.filter((m) => m.action === 'skip').length,
    events,
  });

  const notReady = (): ImportPlan => ({
    ready: false,
    batchId,
    blockers,
    warnings,
    members,
    rows,
    skipped,
    currencies,
    baseBalances: null,
    counts: counts(0),
    dateRange,
    events: [],
  });

  if (blockers.length > 0) return notReady();

  // Events.
  const joinDate = dateRange?.from ?? options.clientTs.slice(0, 10);
  const memberIdOf = (index: number): string => members[index]?.memberId as string;
  const events: ClientEvent[] = [];
  const baseTotals = new Map<string, bigint>();
  const addBase = (id: string, v: number): void => {
    baseTotals.set(id, (baseTotals.get(id) ?? 0n) + BigInt(v));
  };
  const push = (entityId: string, body: object, line: number | null): boolean => {
    const parsed = ClientEvent.safeParse({
      id: options.nextId(),
      group_id: options.groupId,
      entity_id: entityId,
      base_version: 0,
      author_kind: 'member',
      author_member_id: options.authorMemberId,
      device_id: options.deviceId,
      batch_id: batchId,
      client_ts: options.clientTs,
      schema_version: IMPORT_EVENT_SCHEMA_VERSION,
      ...body,
    });
    if (!parsed.success) {
      blockers.push(
        issue('EVENT_INVALID', 'An event for the import did not pass the event schema', line),
      );
      return false;
    }
    events.push(parsed.data);
    return true;
  };

  for (const m of members) {
    if (m.action !== 'create' || m.memberId === null || m.name === null) continue;
    push(
      m.memberId,
      {
        type: 'member.added',
        entity_type: 'member',
        payload: {
          name: m.name,
          periods: [{ join_date: joinDate, leave_date: null }],
          payment_handles: [],
        },
      },
      null,
    );
  }

  const buildRow = (b: Built, k: number): void => {
    const row = b.row;
    const rate = rateOf(row) as string;
    const foreign = row.currency !== base;
    const rateFields = foreign
      ? { rate, rate_source: 'manual' as const }
      : { rate: SAME_CURRENCY_RATE };
    if (b.transfer !== undefined) {
      const t = b.transfer;
      const baseAmount = foreign ? convertMinor(t.amount, rate, row.currency, base) : t.amount;
      if (baseAmount < 1) {
        blockers.push(
          issue(
            'RATE_TOO_SMALL',
            'A payment is worth less than one minor unit at the given rate',
            row.line,
          ),
        );
        return;
      }
      const payload = {
        from_member_id: memberIdOf(t.from),
        to_member_id: memberIdOf(t.to),
        amount: t.amount,
        currency: row.currency,
        ...rateFields,
        base_amount: baseAmount,
        settled_date: row.date,
        method: 'manual' as const,
        note: null,
      };
      if (validateSettlementRate(payload, base).length > 0) {
        blockers.push(issue('EVENT_INVALID', 'A payment did not pass the core checks', row.line));
        return;
      }
      if (
        push(
          b.entityId,
          { type: 'settlement.created', entity_type: 'settlement', payload },
          row.line,
        )
      ) {
        addBase(payload.from_member_id, baseAmount);
        addBase(payload.to_member_id, -baseAmount);
      }
      return;
    }
    const e = b.expense;
    if (e === undefined) return;
    const payers: MemberLine[] = [];
    const owed: MemberLine[] = [];
    for (let i = 0; i < width; i++) {
      const p = e.paid[i] as number;
      const o = e.owed[i] as number;
      if (p !== 0) payers.push({ member_id: memberIdOf(i), amount: p });
      if (o !== 0) owed.push({ member_id: memberIdOf(i), amount: o });
    }
    payers.sort((a, c) => compareMemberIds(a.member_id, c.member_id));
    const { split, shares } = chooseSplit(e.amount, owed);
    rows[k] = { ...(rows[k] as PlannedRow), split: split.method === 'equal' ? 'equal' : 'exact' };
    const converted = convertExpenseLines({
      amount: e.amount,
      currency: row.currency,
      baseCurrency: base,
      rate,
      payers,
      shares,
    });
    const payload: ExpenseCreatedPayload = {
      title: e.title,
      expense_date: row.date,
      category_id: settleUpCategoryEntityId(row.category) as ExpenseCreatedPayload['category_id'],
      amount: e.amount,
      currency: row.currency,
      rate,
      rate_source: foreign ? 'manual' : 'provider',
      base_amount: converted.base_amount,
      payers: converted.payers as ExpenseCreatedPayload['payers'],
      split,
      shares: converted.shares as ExpenseCreatedPayload['shares'],
      items: [],
      preset_id: null,
      recurring_bill_id: null,
      occurrence_date: null,
      note: null,
    };
    if (validateExpenseInvariants(payload, { baseCurrency: base }).length > 0) {
      blockers.push(issue('EVENT_INVALID', 'An expense did not pass the core checks', row.line));
      return;
    }
    if (push(b.entityId, { type: 'expense.created', entity_type: 'expense', payload }, row.line)) {
      for (const l of converted.payers) addBase(l.member_id, l.base_amount);
      for (const l of converted.shares) addBase(l.member_id, -l.base_amount);
    }
  };
  built.forEach((b, k) => {
    try {
      buildRow(b, k);
    } catch {
      // Core helpers throw on values past the money limits (a huge amount times a large rate).
      blockers.push(
        issue('EVENT_INVALID', 'A row could not be converted into a valid event', b.row.line),
      );
    }
  });
  if (blockers.length > 0) return notReady();

  // Second balance check, on the built events themselves.
  const fromEvents = new Map<string, Map<string, bigint>>();
  const addEvent = (currency: string, id: string, v: number): void => {
    const byMember = fromEvents.get(currency) ?? new Map<string, bigint>();
    fromEvents.set(currency, byMember);
    byMember.set(id, (byMember.get(id) ?? 0n) + BigInt(v));
  };
  for (const ev of events) {
    if (ev.type === 'expense.created') {
      for (const p of ev.payload.payers) addEvent(ev.payload.currency, p.member_id, p.amount);
      for (const s of ev.payload.shares) addEvent(ev.payload.currency, s.member_id, -s.amount);
    } else if (ev.type === 'settlement.created') {
      addEvent(ev.payload.currency, ev.payload.from_member_id, ev.payload.amount);
      addEvent(ev.payload.currency, ev.payload.to_member_id, -ev.payload.amount);
    }
  }
  for (const code of codes) {
    for (const m of file.members) {
      const id = members[m.index]?.memberId;
      const want = expected.get(code)?.[m.index] ?? 0n;
      const got = id === null || id === undefined ? 0n : (fromEvents.get(code)?.get(id) ?? 0n);
      if (want !== got) {
        blockers.push(
          issue(
            'BALANCE_MISMATCH',
            `The imported ${code} balance of a member differs from the file`,
            null,
            m.column,
          ),
        );
      }
    }
  }
  if (blockers.length > 0) return notReady();

  push(
    batchId,
    {
      type: 'import.committed',
      entity_type: 'batch',
      payload: { source: 'settleup', file_sha256: options.fileSha256, event_count: events.length },
    },
    null,
  );
  if (blockers.length > 0) return notReady();

  const baseBalances = [...baseTotals.entries()]
    .map(([memberId, v]) => ({ memberId, amount: Number(v) }))
    .sort((a, b) => compareMemberIds(a.memberId, b.memberId));

  return {
    ready: true,
    batchId,
    blockers,
    warnings,
    members,
    rows,
    skipped,
    currencies,
    baseBalances,
    counts: counts(events.length),
    dateRange,
    events,
  };
}
