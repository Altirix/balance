import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  everyExpense,
  computeBalances,
  parseSettleUpCsv,
  planSettleUpImport,
  settleUpRowNets,
  type ImportPlan,
  type MemberMapping,
  type SettleUpFile,
  type SettleUpImportOptions,
} from '../../src/index';
import {
  AUTHOR_ID,
  balancesByCurrency,
  CLIENT_TS,
  DEVICE_ID,
  FILE_SHA,
  GROUP_ID,
  idSource,
  startGroup,
} from './helpers';

/** Reads a file from `tests/fixtures/settleup`. */
export function settleUpFixture(name: string): string {
  const url = new URL(`../../../../tests/fixtures/settleup/${name}`, import.meta.url);
  return readFileSync(fileURLToPath(url), 'utf8');
}

/** Bytes of a Settle Up fixture, BOM included. */
export function settleUpFixtureBytes(name: string): Uint8Array {
  const url = new URL(`../../../../tests/fixtures/settleup/${name}`, import.meta.url);
  return new Uint8Array(readFileSync(fileURLToPath(url)));
}

/** Parses Settle Up text and fails when the file stops. */
export function parseSettleUp(text: string | Uint8Array): SettleUpFile {
  const result = parseSettleUpCsv(text);
  if (!result.ok) throw new Error(`${result.error.code} line ${String(result.error.line)}`);
  return result.file;
}

/** Plan options with the test context. Every member becomes a new member unless `mapping` says. */
export function settleUpOptions(
  file: SettleUpFile,
  overrides: Partial<SettleUpImportOptions> = {},
): SettleUpImportOptions {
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

/** Plans an import and fails when the plan is not ready. */
export function readySettleUpPlan(
  file: SettleUpFile,
  overrides: Partial<SettleUpImportOptions> = {},
): ImportPlan {
  const plan = planSettleUpImport(file, settleUpOptions(file, overrides));
  if (!plan.ready) throw new Error(`plan not ready: ${JSON.stringify(plan.blockers)}`);
  return plan;
}

/** Nets per currency and member index, summed over the rows with the independent rule. */
export function fileNets(file: SettleUpFile): Map<string, bigint[]> {
  const out = new Map<string, bigint[]>();
  for (const row of file.rows) {
    const nets = settleUpRowNets(row, file.members.length);
    const sums = out.get(row.currency) ?? nets.map(() => 0n);
    nets.forEach((v, i) => {
      sums[i] = (sums[i] as bigint) + v;
    });
    out.set(row.currency, sums);
  }
  return out;
}

/**
 * Pushes the plan into a new group, folds it with the real projection, and checks the balance
 * of each member per currency against `expected` (member index order), zero sums, and the base
 * balances of the plan. Returns the projection state.
 */
export function importSettleUp(
  plan: ImportPlan,
  expected: Map<string, readonly (number | bigint)[]>,
  base = 'GBP',
) {
  const { log } = startGroup(base);
  log.push(plan.events);
  const state = log.state;
  const ids = plan.members.map((m) => m.memberId as string);
  const projected = balancesByCurrency(everyExpense(state));
  for (const [currency, values] of expected) {
    values.forEach((v, i) => {
      const got = projected.get(currency)?.get(ids[i] as string) ?? 0;
      if (BigInt(got) !== BigInt(v)) {
        throw new Error(`${currency} member ${String(i)}: got ${String(got)}, want ${String(v)}`);
      }
    });
  }
  for (const byMember of projected.values()) {
    if ([...byMember.values()].reduce((a, b) => a + b, 0) !== 0) throw new Error('not zero sum');
  }
  const baseBalances = computeBalances(everyExpense(state));
  if ([...baseBalances.values()].reduce((a, b) => a + b, 0) !== 0) {
    throw new Error('base not zero sum');
  }
  for (const b of plan.baseBalances ?? []) {
    if (baseBalances.get(b.memberId) !== b.amount) throw new Error('base balance differs');
  }
  return state;
}
