import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  parseSplitwiseCsv,
  planSplitwiseImport,
  suggestMemberMapping,
  type ImportPlan,
  type MemberMapping,
  type SplitwiseFile,
} from '@balance/core';
import { newId } from '@balance/schema';
import { getDb } from '../src/db/store';
import { existingMembersOf, planInputFor } from '../src/features/import';
import { loadState } from '../src/group/local';
import { FakeServer } from './sync/fake-server';
import { SYNC_TOKEN } from './sync/support';
import { world } from './world';

const FIXTURES = resolve(import.meta.dirname, '../../../tests/fixtures/splitwise');

const SETTLEUP_FIXTURES = resolve(import.meta.dirname, '../../../tests/fixtures/settleup');

/** Text of a Settle Up fixture file. */
export function settleUpText(name: string): string {
  return readFileSync(resolve(SETTLEUP_FIXTURES, `${name}.csv`), 'utf8');
}

/** Bytes of a Settle Up fixture file. */
export function settleUpBytes(name: string): Uint8Array {
  return new Uint8Array(readFileSync(resolve(SETTLEUP_FIXTURES, `${name}.csv`)));
}

/** A `File` of a Settle Up fixture, for the file picker. */
export function settleUpFile(name: string): File {
  return new File([settleUpBytes(name) as BlobPart], `${name}.csv`, { type: 'text/csv' });
}

/** Text of a Splitwise fixture file. */
export function fixtureText(name: string): string {
  return readFileSync(resolve(FIXTURES, `${name}.csv`), 'utf8');
}

/** Bytes of a Splitwise fixture file. */
export function fixtureBytes(name: string): Uint8Array {
  return new Uint8Array(readFileSync(resolve(FIXTURES, `${name}.csv`)));
}

/** A `File` of a fixture, for the file picker. */
export function fixtureFile(name: string): File {
  return new File([fixtureBytes(name) as BlobPart], `${name}.csv`, { type: 'text/csv' });
}

/** The default group, and Dinner (60.00, Ana paid, Ana and Ben share), as it is on the server. */
export type OnServer = Awaited<ReturnType<typeof groupOnServer>>;

/**
 * The default group with Dinner, saved on this device as the importer's (Ana is selected), and
 * the same log on a fake server.
 */
export async function groupOnServer() {
  const deviceId = 'device-of-importer';
  await getDb().meta.put({ key: 'device_id', value: deviceId });
  const g = await world()
    .expense({ title: 'Dinner', payers: { Ana: 6000 }, shares: { Ana: 3000, Ben: 3000 } })
    .save({ token: SYNC_TOKEN });
  return { ...g, deviceId, server: new FakeServer(g.groupId, SYNC_TOKEN, g.events) };
}

/** Parses CSV text, failing the test when the file cannot be read. */
export function parsed(text: string): SplitwiseFile {
  const result = parseSplitwiseCsv(text);
  if (!result.ok) throw new Error(`cannot parse: ${result.error.code}`);
  return result.file;
}

/**
 * A ready plan for CSV text on the world's group: columns whose name equals a member map to that
 * member, others are new. `mapping` can override a column. `rates` are the manual rates.
 */
export async function planOf(
  w: OnServer,
  text: string,
  options: {
    mapping?: Record<number, MemberMapping>;
    rates?: Record<string, string>;
    sha?: string;
  } = {},
): Promise<ImportPlan> {
  const file = parsed(text);
  const state = await loadState(w.groupId);
  const suggested = suggestMemberMapping(file, existingMembersOf(state));
  const mapping = suggested.map((m, i) => options.mapping?.[i] ?? m);
  const input = planInputFor({
    groupId: w.groupId,
    baseCurrency: 'GBP',
    authorMemberId: w.ana,
    deviceId: w.deviceId,
    state,
    mapping,
    rates: options.rates ?? {},
    fileSha256: options.sha ?? 'a'.repeat(64),
  });
  return planSplitwiseImport(file, { ...input, nextId: newId });
}

/** Splitwise CSV text with `rows` expenses between Ana and Ben, and a matching total row. */
export function bigCsv(rows: number): string {
  const lines = ['Date,Description,Category,Cost,Currency,Ana,Ben', ''];
  let ana = 0;
  for (let i = 0; i < rows; i += 1) {
    const cost = 1000 + i;
    const half = Math.floor(cost / 2);
    // Ana pays and Ben owes his half.
    ana += half;
    const day = String((i % 27) + 1).padStart(2, '0');
    lines.push(
      `2026-03-${day},Item ${i},General,${(cost / 100).toFixed(2)},GBP,${(half / 100).toFixed(2)},-${(half / 100).toFixed(2)}`,
    );
  }
  lines.push('');
  lines.push(
    `2026-03-28,Total balance, , ,GBP,${(ana / 100).toFixed(2)},-${(ana / 100).toFixed(2)}`,
  );
  return `${lines.join('\n')}\n`;
}
