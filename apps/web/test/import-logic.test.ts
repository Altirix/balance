import { createHash } from 'node:crypto';
import { MAX_IMPORT_FILE_BYTES } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  canLeaveMembers,
  canLeaveRates,
  checkRate,
  columnIsEmpty,
  createImportRunner,
  duplicateColumns,
  existingMembersOf,
  handleRequest,
  membersProblem,
  parseBytes,
  sourceFor,
  reducer,
  rowsByCurrency,
  START,
  stepNumber,
  repeatChoices,
  stepsFor,
  usableRates,
  type LoadedFile,
  type WizardState,
} from '../src/features/import';
import { loadState } from '../src/group/local';
import { resetAll } from './helpers';
import { fixtureBytes, fixtureText, parsed, planOf, seedWorld } from './import-support';

function loaded(name: string, mapping: WizardState['mapping'], needed: string[]): WizardState {
  const file = parsed(fixtureText(name));
  const entry: LoadedFile = {
    name: `${name}.csv`,
    size: 1,
    sha256: 'b'.repeat(64),
    file,
    source: 'splitwise',
  };
  return reducer(START, { type: 'loaded', loaded: entry, mapping, needed });
}

describe('wizard steps', () => {
  it('goes file, members, rates, repeats, preview, and skips rates when no currency needs one', () => {
    expect(stepsFor([])).toEqual(['file', 'members', 'repeats', 'preview']);
    expect(stepsFor(['EUR'])).toEqual(['file', 'members', 'rates', 'repeats', 'preview']);

    let state = loaded('simple-3-members', [], []);
    expect(state.step).toBe('members');
    expect(stepNumber(state)).toEqual({ n: 1, total: 3 });
    state = reducer(state, { type: 'next' });
    expect(state.step).toBe('repeats');
    state = reducer(state, { type: 'next' });
    expect(state.step).toBe('preview');
    expect(stepNumber(state)).toEqual({ n: 3, total: 3 });
    expect(reducer(state, { type: 'next' }).step).toBe('preview');
    state = reducer(state, { type: 'back' });
    expect(state.step).toBe('repeats');
  });

  it('visits the rate step for a foreign currency, in both directions', () => {
    let state = loaded('multi-currency', [], ['EUR', 'JPY', 'KWD']);
    expect(stepNumber(state)).toEqual({ n: 1, total: 4 });
    state = reducer(state, { type: 'next' });
    expect(state.step).toBe('rates');
    state = reducer(state, { type: 'next' });
    expect(state.step).toBe('repeats');
    state = reducer(state, { type: 'next' });
    expect(state.step).toBe('preview');
    state = reducer(state, { type: 'back' });
    expect(state.step).toBe('repeats');
    state = reducer(state, { type: 'back' });
    expect(state.step).toBe('rates');
    state = reducer(state, { type: 'back' });
    expect(state.step).toBe('members');
    state = reducer(state, { type: 'back' });
    expect(state.step).toBe('file');
    expect(reducer(state, { type: 'back' }).step).toBe('file');
  });

  it('keeps one choice for each column and one rate text for each currency', () => {
    let state = loaded('simple-3-members', [{ kind: 'new', name: 'Ana' }], []);
    state = reducer(state, { type: 'map', index: 0, mapping: { kind: 'skip' } });
    expect(state.mapping).toEqual([{ kind: 'skip' }]);
    state = reducer(state, { type: 'rate', code: 'EUR', text: '0,85' });
    state = reducer(state, { type: 'rate', code: 'JPY', text: '0.005' });
    expect(state.rates).toEqual({ EUR: '0,85', JPY: '0.005' });
    state = reducer(state, { type: 'repeat', key: 'rent', keep: false });
    state = reducer(state, { type: 'repeat', key: 'rent', keep: true, amountMode: 'varies' });
    expect(repeatChoices(state)).toEqual([{ key: 'rent', keep: true, amountMode: 'varies' }]);
    expect(reducer(state, { type: 'reset' })).toEqual(START);
  });

  it('does not go on without a file', () => {
    expect(reducer(START, { type: 'next' })).toEqual(START);
  });
});

describe('member choices', () => {
  it('finds columns with no amount, so only they can be left out', () => {
    const file = parsed(
      'Date,Description,Category,Cost,Currency,Ana,Ben,Zed\n\n2026-01-01,Tea,General,2.00,GBP,1.00,-1.00,0.00\n',
    );
    expect([0, 1, 2].map((i) => columnIsEmpty(file, i))).toEqual([false, false, true]);
    expect(
      membersProblem(
        file,
        [{ kind: 'new', name: 'a' }, { kind: 'new', name: 'b' }, { kind: 'skip' }],
        [],
      ),
    ).toBeNull();
    expect(
      membersProblem(file, [{ kind: 'skip' }, { kind: 'new', name: 'b' }, { kind: 'skip' }], []),
    ).toBe('skip');
  });

  it('refuses two columns on one member and a member that is not in the group', () => {
    const file = parsed(fixtureText('simple-3-members'));
    const existing = [{ id: 'm1', name: 'Ana' }];
    const twice = [
      { kind: 'existing', memberId: 'm1' },
      { kind: 'existing', memberId: 'm1' },
      { kind: 'new', name: 'Cleo' },
    ] as const;
    expect([...duplicateColumns(twice)]).toEqual([0, 1]);
    expect(membersProblem(file, twice, existing)).toBe('twice');
    expect(
      membersProblem(
        file,
        [
          { kind: 'existing', memberId: 'zz' },
          { kind: 'new', name: 'B' },
          { kind: 'new', name: 'C' },
        ],
        existing,
      ),
    ).toBe('unknown');
  });

  it('gates the next button of the member and rate steps', () => {
    const state = loaded(
      'multi-currency',
      [
        { kind: 'new', name: 'Ana' },
        { kind: 'new', name: 'Ben' },
      ],
      ['EUR', 'JPY', 'KWD'],
    );
    expect(canLeaveMembers(state, [])).toBe(true);
    expect(canLeaveRates(state, 'GBP')).toBe(false);
    const typed = { ...state, rates: { EUR: '0.85', JPY: '0.0052', KWD: '2.5' } };
    expect(canLeaveRates(typed, 'GBP')).toBe(true);
    expect(canLeaveRates({ ...typed, rates: { ...typed.rates, JPY: '0' } }, 'GBP')).toBe(false);
  });

  it('counts the rows of each currency for the rate step', () => {
    const counts = rowsByCurrency(parsed(fixtureText('multi-currency')));
    expect([...counts]).toEqual([
      ['EUR', 1],
      ['JPY', 2],
      ['GBP', 1],
      ['KWD', 1],
    ]);
  });
});

describe('typed rates', () => {
  it('reads a rate like the own-rate field of an expense', () => {
    expect(checkRate('', 'EUR', 'GBP')).toEqual({ status: 'empty' });
    expect(checkRate('0.85', 'EUR', 'GBP')).toEqual({ status: 'ok', rate: '0.85' });
    expect(checkRate('0,85', 'EUR', 'GBP')).toEqual({ status: 'ok', rate: '0.85' });
    expect(checkRate('.5', 'EUR', 'GBP')).toEqual({ status: 'ok', rate: '0.5' });
    expect(checkRate('0', 'EUR', 'GBP').status).toBe('invalid');
    expect(checkRate('abc', 'EUR', 'GBP')).toEqual({ status: 'empty' });
  });

  it('gives the plan canonical rates, or null while one is missing', () => {
    expect(usableRates(['EUR', 'JPY'], { EUR: '0,85', JPY: '0.0052' }, 'GBP')).toEqual({
      EUR: '0.85',
      JPY: '0.0052',
    });
    expect(usableRates(['EUR', 'JPY'], { EUR: '0.85' }, 'GBP')).toBeNull();
    expect(usableRates([], {}, 'GBP')).toEqual({});
  });
});

describe('work of the worker (parse and plan)', () => {
  it('parses the bytes and gives the SHA-256 of the file', async () => {
    const bytes = fixtureBytes('simple-3-members');
    const out = await parseBytes(bytes);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(out.file.members.map((m) => m.name)).toEqual(['Ana', 'Ben', 'Cleo']);
  });

  it('answers a file problem with a fixed message that holds no text of the file', async () => {
    const broken = await parseBytes(fixtureBytes('broken-quote'));
    expect(broken).toMatchObject({ ok: false, error: { code: 'UNTERMINATED_QUOTE' } });
    const bad = await parseBytes(new Uint8Array([0x44, 0xff, 0xfe]));
    expect(bad).toMatchObject({ ok: false, error: { code: 'FILE_NOT_UTF8' } });
    const big = await parseBytes(new Uint8Array(MAX_IMPORT_FILE_BYTES + 1));
    expect(big).toMatchObject({ ok: false, error: { code: 'FILE_TOO_LARGE' } });
  });

  it('runs a request the way the worker does, with the same ID in the answer', async () => {
    const bytes = fixtureBytes('payments');
    const answer = await handleRequest({ id: 7, kind: 'parse', bytes: bytes.slice().buffer });
    expect(answer).toMatchObject({ id: 7, kind: 'parse', output: { ok: true } });
    const failed = await handleRequest({
      id: 8,
      kind: 'plan',
      file: null as never,
      input: null as never,
    });
    expect(failed).toEqual({ id: 8, kind: 'failed' });
  });

  it('plans a file against the group: counts, balances that match, a commit event last', async () => {
    await resetAll();
    const w = await seedWorld();
    const plan = await planOf(w, fixtureText('payments'), {
      mapping: { 2: { kind: 'existing', memberId: w.chloe } },
    });
    expect(plan.ready).toBe(true);
    expect(plan.counts).toMatchObject({
      expenses: 3,
      settlements: 2,
      membersCreated: 0,
      membersMapped: 3,
    });
    expect(plan.dateRange).toEqual({ from: '2026-04-01', to: '2026-04-05' });
    expect(plan.currencies).toHaveLength(1);
    expect(plan.currencies[0]?.matches).toBe(true);
    expect(plan.events.at(-1)).toMatchObject({ type: 'import.committed', batch_id: plan.batchId });
    expect(plan.events.slice(0, -1).every((e) => e.batch_id === plan.batchId)).toBe(true);
    expect(plan.events.every((e) => e.author_member_id === w.ana)).toBe(true);
  });

  it('makes a plan with blockers, and no events, when a rate is missing', async () => {
    await resetAll();
    const w = await seedWorld();
    const plan = await planOf(w, fixtureText('multi-currency'));
    expect(plan.ready).toBe(false);
    expect(plan.events).toEqual([]);
    expect(plan.blockers.map((b) => b.code)).toContain('RATE_MISSING');
  });

  it('runs in the page when there is no worker, with the same results', async () => {
    const runner = createImportRunner();
    const first = await runner.parse(fixtureBytes('thirds'));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    await resetAll();
    const w = await seedWorld();
    const state = await loadState(w.groupId);
    const plan = await runner.plan(first.file, {
      groupId: w.groupId,
      baseCurrency: 'GBP',
      authorMemberId: w.ana,
      deviceId: w.deviceId,
      clientTs: '2026-12-05T10:00:00.000Z',
      existingMembers: existingMembersOf(state),
      mapping: first.file.members.map((m) => ({ kind: 'new' as const, name: m.name })),
      rates: {},
      fileSha256: first.sha256,
    });
    expect(plan.ready).toBe(true);
    runner.dispose();
  });

  it('keeps hostile names and titles as plain text in the plan', async () => {
    await resetAll();
    const w = await seedWorld();
    const plan = await planOf(w, fixtureText('names-and-formulas'));
    const names = plan.members.map((m) => m.sourceName);
    expect(names.some((n) => /^[=+@-]/.test(n))).toBe(true);
    const titleTypes = plan.events.flatMap((event) =>
      event.type === 'expense.created' ? [typeof event.payload.title] : [],
    );
    expect(titleTypes.filter((type) => type !== 'string')).toEqual([]);
  });
});

describe('source adapter', () => {
  it('serves Splitwise by default and for an unknown ID', () => {
    expect(sourceFor()).toBe(sourceFor('splitwise'));
    expect(sourceFor('other')).toBe(sourceFor('splitwise'));
    expect(sourceFor('settleup')).not.toBe(sourceFor('splitwise'));
    expect(sourceFor().parse(fixtureBytes('thirds')).ok).toBe(true);
  });
});
