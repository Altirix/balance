import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ClientEvent, StoredEvent } from '@balance/schema';
import {
  ProjectionBuilder,
  compareMemberIds,
  emptyState,
  planSplitwiseImport,
  stampEvent,
  type BalanceSource,
  type ExistingMember,
  type ImportPlan,
  type MemberMapping,
  type ProjectionState,
  type SplitwiseFile,
  type SplitwiseImportOptions,
} from '../../src/index';

/** Group of every import test. */
export const GROUP_ID = '0190a000-0000-7000-8000-00000000a001';
/** The member who imports. */
export const AUTHOR_ID = '0190a000-0000-7000-8000-00000000a002';
export const DEVICE_ID = 'importDevice01';
export const CLIENT_TS = '2026-12-05T10:00:00.000Z';
export const FILE_SHA = 'ab'.repeat(32);
const SERVER_TS = '2026-12-05T10:00:01.000Z';

/** Reads a file from `tests/fixtures/splitwise`. */
export function fixture(name: string): string {
  const url = new URL(`../../../../tests/fixtures/splitwise/${name}`, import.meta.url);
  return readFileSync(fileURLToPath(url), 'utf8');
}

/** Bytes of a fixture file, BOM included. */
export function fixtureBytes(name: string): Uint8Array {
  const url = new URL(`../../../../tests/fixtures/splitwise/${name}`, import.meta.url);
  return new Uint8Array(readFileSync(fileURLToPath(url)));
}

/** Deterministic UUIDv7 source: the same sequence on every call to `idSource()`. */
export function idSource(prefix = '0190b000'): () => string {
  let n = 0;
  return () => {
    n += 1;
    return `${prefix}-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
  };
}

/** Plan options with the test context. Every column becomes a new member unless `mapping` says. */
export function options(
  file: SplitwiseFile,
  overrides: Partial<SplitwiseImportOptions> = {},
): SplitwiseImportOptions {
  const mapping: MemberMapping[] = file.members.map((m) => ({ kind: 'new', name: m.name }));
  return {
    groupId: GROUP_ID,
    baseCurrency: 'GBP',
    authorMemberId: AUTHOR_ID,
    deviceId: DEVICE_ID,
    clientTs: CLIENT_TS,
    existingMembers: [{ id: AUTHOR_ID, name: 'Importer' }],
    mapping,
    rates: {},
    fileSha256: FILE_SHA,
    nextId: idSource(),
    ...overrides,
  };
}

/** Plans an import and fails the test when the plan is not ready. */
export function readyPlan(file: SplitwiseFile, overrides: Partial<SplitwiseImportOptions> = {}) {
  const plan = planSplitwiseImport(file, options(file, overrides));
  if (!plan.ready) {
    throw new Error(`plan not ready: ${JSON.stringify(plan.blockers)}`);
  }
  return plan;
}

/** Applies client events like the server: stamp with the next seq, parse, apply. */
export class TestLog {
  private readonly builder: ProjectionBuilder;
  private seq = 0;
  readonly stored: StoredEvent[] = [];

  constructor(state: ProjectionState = emptyState(GROUP_ID)) {
    this.builder = new ProjectionBuilder(state);
  }

  push(events: readonly ClientEvent[]): void {
    for (const e of events) {
      const client = ClientEvent.parse(e);
      this.seq += 1;
      const stored = StoredEvent.parse(
        stampEvent(this.builder.state, client, { seq: this.seq, serverTs: SERVER_TS }),
      );
      this.builder.apply(stored);
      this.stored.push(stored);
    }
  }

  get state(): ProjectionState {
    return this.builder.finish();
  }
}

/** A group in `base` with the author and optional other members, ready for an import. */
export function startGroup(
  base = 'GBP',
  others: readonly ExistingMember[] = [],
): { log: TestLog; existing: ExistingMember[] } {
  const log = new TestLog();
  const env = (entityId: string, n: number) => ({
    id: `0190c000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`,
    group_id: GROUP_ID,
    entity_id: entityId,
    base_version: 0,
    author_kind: 'member' as const,
    author_member_id: AUTHOR_ID,
    device_id: DEVICE_ID,
    batch_id: null,
    client_ts: CLIENT_TS,
    schema_version: 1,
  });
  const members: ExistingMember[] = [{ id: AUTHOR_ID, name: 'Importer' }, ...others];
  log.push([
    ClientEvent.parse({
      ...env(GROUP_ID, 1),
      type: 'group.created',
      entity_type: 'group',
      payload: { name: 'Import test', base_currency: base, time_zone: 'Europe/London' },
    }),
    ...members.map((m, i) =>
      ClientEvent.parse({
        ...env(m.id, 2 + i),
        type: 'member.added',
        entity_type: 'member',
        payload: {
          name: m.name,
          periods: [{ join_date: '2025-01-01', leave_date: null }],
          payment_handles: [],
        },
      }),
    ),
  ]);
  return { log, existing: members };
}

/** Member ID of each column, from a ready plan. */
export function columnIds(plan: ImportPlan): string[] {
  return plan.members.map((m) => m.memberId as string);
}

function addCurrencyLine(
  totals: Map<string, Map<string, bigint>>,
  currency: string,
  id: string,
  v: number,
) {
  let byMember = totals.get(currency);
  if (byMember === undefined) {
    byMember = new Map();
    totals.set(currency, byMember);
  }
  byMember.set(id, (byMember.get(id) ?? 0n) + BigInt(v));
}

/**
 * Balance of each member per original currency, from the projection (04 Algorithms section 10.6).
 * Same rule as `computeBalances` (section 5.1) but on original amounts, not base amounts:
 * non-deleted expenses add payer amounts and subtract share amounts; non-deleted settlements add
 * the amount to `from` and subtract it from `to`. Only members with a line in a currency appear
 * in its map. Rates never enter, so the result matches a Splitwise total balance row exactly.
 */
export function balancesByCurrency(
  state: BalanceSource,
): ReadonlyMap<string, ReadonlyMap<string, number>> {
  const totals = new Map<string, Map<string, bigint>>();
  for (const expense of Object.values(state.expenses)) {
    if (expense.deleted) continue;
    const { currency, payers, shares } = expense.data;
    for (const p of payers) addCurrencyLine(totals, currency, p.member_id, p.amount);
    for (const s of shares) addCurrencyLine(totals, currency, s.member_id, -s.amount);
  }
  for (const settlement of Object.values(state.settlements)) {
    if (settlement.deleted) continue;
    const { currency, from_member_id: from, to_member_id: to, amount } = settlement.data;
    addCurrencyLine(totals, currency, from, amount);
    addCurrencyLine(totals, currency, to, -amount);
  }
  const out = new Map<string, ReadonlyMap<string, number>>();
  for (const code of [...totals.keys()].sort()) {
    const byMember = totals.get(code) as Map<string, bigint>;
    const ids = [...byMember.keys()].sort(compareMemberIds);
    out.set(code, new Map(ids.map((id) => [id, Number(byMember.get(id))])));
  }
  return out;
}
