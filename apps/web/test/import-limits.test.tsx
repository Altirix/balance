import { DEFAULT_MAX_BATCH_BYTES, MAX_EXPORT_EVENTS } from '@balance/schema';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '../src/db/schema';
import { defaultSyncRound } from '../src/features/export/run-import';
import {
  checkImportCapacity,
  countedEventBytes,
  countedPlanBytes,
  planTooLarge,
  discardImport,
  loadJob,
  NO_ROOM_CODE,
  OPEN_LIMIT_CODE,
  startImport,
  type ImportFile,
  type ImportRunner,
} from '../src/features/import';
import { loadOutbox } from '../src/group/local';
import { en } from '../src/i18n/en';
import { PreviewStep } from '../src/screens/import/PreviewStep';
import { RunStep } from '../src/screens/import/RunStep';
import { resetAll } from './helpers';
import { fixtureText, planOf, seedWorld } from './import-support';

type World = Awaited<ReturnType<typeof seedWorld>>;

/**
 * The fake server, plus `GET /v1/groups/{id}` with a head seq. `head` null answers 404, like a
 * server that cannot be read, so the app falls back to its own cursor.
 */
function serve(w: World, head: number | null) {
  const posts: string[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input), 'http://local');
    const method = init?.method ?? 'GET';
    if (method === 'GET' && url.pathname === `/v1/groups/${w.groupId}`) {
      if (head === null) return new Response('{}', { status: 404 });
      return new Response(
        JSON.stringify({
          id: w.groupId,
          name: 'Flat',
          base_currency: 'GBP',
          time_zone: 'Europe/London',
          head_seq: head,
          pin_set: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (method === 'POST') posts.push(url.pathname);
    return w.server.fetch(input, init);
  });
  return posts;
}

beforeEach(resetAll);
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('room in the group before the first push', () => {
  it('stops with a clear result when head_seq plus the plan exceeds the limit', async () => {
    const w = await seedWorld();
    const posts = serve(w, MAX_EXPORT_EVENTS - 3);
    const plan = await planOf(w, fixtureText('payments'));
    const before = w.server.log.length;

    const result = await startImport(plan);
    expect(result.outcome).toBe('refused');
    expect(result.code).toBe(NO_ROOM_CODE);
    expect(result.noRoom).toMatchObject({
      fits: false,
      used: MAX_EXPORT_EVENTS - 3,
      adding: plan.events.length,
      limit: MAX_EXPORT_EVENTS,
    });
    // Nothing was saved or sent.
    expect(posts).toEqual([]);
    expect(w.server.log).toHaveLength(before);
    expect(await loadJob(w.groupId)).toBeNull();
    expect(await loadOutbox(w.groupId)).toEqual([]);
  });

  it('allows an import that fills the group to exactly the limit', async () => {
    const w = await seedWorld();
    const plan = await planOf(w, fixtureText('payments'));
    serve(w, MAX_EXPORT_EVENTS - plan.events.length);
    expect(await checkImportCapacity(w.groupId, plan.events.length)).toMatchObject({ fits: true });
    serve(w, MAX_EXPORT_EVENTS - plan.events.length + 1);
    expect(await checkImportCapacity(w.groupId, plan.events.length)).toMatchObject({
      fits: false,
    });
  });

  it('counts the events that wait in the outbox, and uses the local cursor when offline', async () => {
    const w = await seedWorld();
    const plan = await planOf(w, fixtureText('payments'));
    serve(w, null);
    await getDb().groups.update(w.groupId, { cursor_seq: MAX_EXPORT_EVENTS - 2 });
    const capacity = await checkImportCapacity(w.groupId, plan.events.length);
    expect(capacity.fits).toBe(false);
    expect(capacity.used).toBe(MAX_EXPORT_EVENTS - 2);
  });

  it('imports normally when there is room', async () => {
    const w = await seedWorld();
    serve(w, 40);
    const plan = await planOf(w, fixtureText('payments'));
    const result = await startImport(plan);
    expect(result).toMatchObject({ outcome: 'done', noRoom: null });
  });
});

describe('BATCH_OPEN_LIMIT and a refused part', () => {
  it('closes nothing that the server does not hold, and plans again with a new batch ID', async () => {
    const w = await seedWorld();
    serve(w, 40);
    w.server.rejectWhen = (e) => (e.batch_id !== null ? 'BATCH_OPEN_LIMIT' : null);
    const first = await planOf(w, fixtureText('payments'));
    const result = await startImport(first);
    expect(result.outcome).toBe('refused');
    expect(result.code).toBe(OPEN_LIMIT_CODE);
    expect(w.server.log.some((e) => e.batch_id === first.batchId)).toBe(false);

    await discardImport(result.job, { memberId: w.ana });
    expect(await loadJob(w.groupId)).toBeNull();
    // The server holds no event of the batch, so there is nothing to roll back.
    expect((await loadOutbox(w.groupId)).map((r) => r.event.type)).toEqual([]);

    // The member tries again later: a new plan has a new batch ID and goes through.
    w.server.rejectWhen = null;
    const second = await planOf(w, fixtureText('payments'));
    expect(second.batchId).not.toBe(first.batchId);
    expect((await startImport(second)).outcome).toBe('done');
    expect(w.server.log.filter((e) => e.type === 'import.committed')).toHaveLength(1);
  });

  it('closes a part that the server holds with base_version 0, then imports with a new batch ID', async () => {
    const w = await seedWorld();
    serve(w, 40);
    const first = await planOf(w, fixtureText('payments'));
    const bad = first.events.find((e) => e.type === 'expense.created');
    // The server stores the other events and refuses this one for good.
    w.server.rejectWhen = (e) => (e.id === bad?.id ? 'INVARIANT_VIOLATION' : null);
    const result = await startImport(first);
    // An atomic push aborts the others, so the batch has no stored event: use the rows that did get in.
    expect(result.outcome).toBe('refused');
    await discardImport(result.job, { memberId: w.ana });
    const queued = (await loadOutbox(w.groupId)).map((r) => r.event);
    for (const event of queued) {
      expect(event).toMatchObject({
        type: 'batch.rolled_back',
        base_version: 0,
        payload: { target_batch_id: first.batchId },
      });
    }
    await defaultSyncRound(w.groupId, getDb());

    w.server.rejectWhen = null;
    const second = await planOf(w, fixtureText('payments'));
    expect(second.batchId).not.toBe(first.batchId);
    expect((await startImport(second)).outcome).toBe('done');
    const commits = w.server.log.filter((e) => e.type === 'import.committed');
    expect(commits.map((e) => e.entity_id)).toEqual([second.batchId]);
  });
});

describe('messages of the run step', () => {
  function show(view: Parameters<typeof RunStep>[0]['view']) {
    render(
      <MemoryRouter>
        <RunStep view={view} onRetry={() => {}} onDiscard={() => {}} />
      </MemoryRouter>,
    );
  }
  const stopped = {
    kind: 'stopped',
    outcome: 'refused',
    sent: 0,
    total: 5,
    refused: 5,
    noRoom: null,
  } as const;

  it('gives BATCH_SIZE_LIMIT its own message', () => {
    show({ ...stopped, code: 'BATCH_SIZE_LIMIT' });
    expect(screen.getByRole('alert')).toHaveTextContent(en.splitwise.run.refusedSize);
  });

  it('words BATCH_SIZE_LIMIT as a file that is too large, not as an app fault', () => {
    show({ ...stopped, code: 'BATCH_SIZE_LIMIT' });
    const text = screen.getByRole('alert').textContent ?? '';
    expect(text).toMatch(/too large for one import/);
    expect(text).toMatch(/Split it into smaller files/);
  });

  it('shows the too-large message when the byte cap stopped the run', () => {
    show({
      ...stopped,
      refused: 0,
      code: NO_ROOM_CODE,
      noRoom: {
        fits: false,
        tooLarge: true,
        bytes: DEFAULT_MAX_BATCH_BYTES + 1,
        byteLimit: DEFAULT_MAX_BATCH_BYTES,
        used: 10,
        adding: 40,
        limit: 100_000,
      },
    });
    expect(screen.getByRole('alert')).toHaveTextContent(en.splitwise.run.tooLarge);
  });

  it('gives BATCH_OPEN_LIMIT its own message', () => {
    show({ ...stopped, code: 'BATCH_OPEN_LIMIT' });
    expect(screen.getByRole('alert')).toHaveTextContent(en.splitwise.run.refusedLimit);
  });

  it('says why an import does not fit, with the numbers', () => {
    show({
      ...stopped,
      refused: 0,
      code: NO_ROOM_CODE,
      noRoom: {
        fits: false,
        tooLarge: false,
        bytes: 0,
        byteLimit: DEFAULT_MAX_BATCH_BYTES,
        used: 99_990,
        adding: 40,
        limit: 100_000,
      },
    });
    expect(screen.getByRole('alert')).toHaveTextContent(
      en.splitwise.run.noRoom(99_990, 40, 100_000),
    );
  });
});

describe('batch byte cap before the first push', () => {
  it('counts a payload like the server: JSON bytes times 4/3 rounded up, plus 400', () => {
    // {"a":"é"} is 10 bytes in UTF-8: 10 * 4 / 3 = 13.33, rounded up to 14.
    expect(countedEventBytes({ a: 'é' })).toBe(14 + 400);
    expect(countedEventBytes({})).toBe(Math.ceil((2 * 4) / 3) + 400);
  });

  it('leaves the commit event out of the sum', async () => {
    const w = await seedWorld();
    const plan = await planOf(w, fixtureText('payments'));
    const body = plan.events.slice(0, -1).reduce((n, e) => n + countedEventBytes(e.payload), 0);
    expect(countedPlanBytes(plan)).toBe(body);
    expect(planTooLarge(plan)).toBe(false);
    expect(planTooLarge(plan, body)).toBe(false);
    expect(planTooLarge(plan, body - 1)).toBe(true);
  });

  it('flags a batch over the cap and fits one at exactly the cap', async () => {
    const w = await seedWorld();
    serve(w, 40);
    expect(
      await checkImportCapacity(w.groupId, 10, getDb(), DEFAULT_MAX_BATCH_BYTES),
    ).toMatchObject({ fits: true, tooLarge: false });
    expect(
      await checkImportCapacity(w.groupId, 10, getDb(), DEFAULT_MAX_BATCH_BYTES + 1),
    ).toMatchObject({ fits: false, tooLarge: true, byteLimit: DEFAULT_MAX_BATCH_BYTES });
  });

  it('stops startImport before anything is saved or sent when the batch is too large', async () => {
    const w = await seedWorld();
    const posts = serve(w, 40);
    const plan = await planOf(w, fixtureText('payments'));
    // Make one payload huge so the counted bytes pass the cap.
    const events = plan.events.map((e, i) =>
      i === 0 ? { ...e, payload: { ...e.payload, pad: 'x'.repeat(DEFAULT_MAX_BATCH_BYTES) } } : e,
    ) as typeof plan.events;
    const result = await startImport({ ...plan, events });
    expect(result.outcome).toBe('refused');
    expect(result.code).toBe(NO_ROOM_CODE);
    expect(result.noRoom).toMatchObject({ tooLarge: true });
    expect(posts).toEqual([]);
    expect(await loadJob(w.groupId)).toBeNull();
    expect(await loadOutbox(w.groupId)).toEqual([]);
  });
});

describe('preview of a plan that is too large', () => {
  it('shows the message early, and not for a plan that fits', async () => {
    const w = await seedWorld();
    const plan = await planOf(w, fixtureText('payments'));
    const view = (tooLarge: boolean) => (
      <MemoryRouter>
        <PreviewStep
          runner={{} as ImportRunner}
          file={{} as ImportFile}
          input={null}
          baseCurrency="GBP"
          plan={plan}
          onPlan={() => {}}
          tooLarge={tooLarge}
        />
      </MemoryRouter>
    );
    const { rerender } = render(view(false));
    expect(screen.queryByText(en.splitwise.preview.tooLarge)).not.toBeInTheDocument();
    rerender(view(true));
    expect(screen.getByRole('alert')).toHaveTextContent(en.splitwise.preview.tooLarge);
  });
});
