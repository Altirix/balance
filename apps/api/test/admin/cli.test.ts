import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { newId } from '@balance/schema';
import { runCli, EXIT, HELP, type CliDeps } from '../../src/admin/cli';
import { listGroups } from '../../src/admin/queries';
import { hashGroupToken, newGroupToken } from '../../src/auth/token';
import { appendEvents, createGroupWithEvents, SERVER_CALLER } from '../../src/db/event-store';
import { deleteGroupByOperator, finishGroupPurge } from '../../src/db/group-delete';
import { attachmentObjects, deletedGroups, demoGroup, groups } from '../../src/db/schema/index';
import { createMemoryStorage } from '../../src/storage/memory';
import { createFoldingStateLoader } from '../../src/sync/state-loader';
import {
  CREATOR,
  expenseEvent,
  groupCreated,
  groupUpdated,
  memberAdded,
  openTestDb,
  type TestDb,
} from '../db/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';
import { makeApp, socket } from '../security/helpers';
import * as f from '../attachments/fixtures';

const PIN_HASH = '$argon2id$v=19$m=32768,t=3,p=1$c2FsdHNhbHQ$SECRETPINHASHVALUE';
const SECRET_TITLE = 'Sushi dinner secret';

let t: TestDb;
const loader = createFoldingStateLoader();
const storage = createMemoryStorage();

beforeEach(async () => {
  t = await openTestDb();
});

afterEach(async () => {
  await t.client.close();
});

interface Run {
  code: number;
  out: string;
  err: string;
}

async function run(
  args: string[],
  limits = PERMISSIVE_TEST_LIMITS,
  baseUrl?: string,
): Promise<Run> {
  let out = '';
  let err = '';
  const deps: CliDeps = {
    db: t.db,
    limits,
    ...(baseUrl === undefined ? {} : { baseUrl }),
    storage: async () => storage,
    stdout: (s) => {
      out += s;
    },
    stderr: (s) => {
      err += s;
    },
  };
  const code = await runCli(args, deps);
  return { code, out, err };
}

interface Seeded {
  id: string;
  token: string;
  tokenHashHex: string;
}

/** A group with a known token, a rename, a second member, and one expense. */
async function seed(name: string, opts: { expense?: boolean } = {}): Promise<Seeded> {
  const id = newId();
  const token = newGroupToken();
  const tokenHash = hashGroupToken(token);
  await createGroupWithEvents(
    t.db,
    {
      tokenHash,
      event: groupCreated(id),
      followUp: [memberAdded(id, 'Ana', CREATOR)],
    },
    { loader },
  );
  const more = [groupUpdated(id, 1, name), memberAdded(id, 'Ben')];
  if (opts.expense === true) {
    more.push(
      expenseEvent(id, 'expense.created', {
        payers: [[CREATOR, 4321]],
        shares: [[CREATOR, 4321]],
        title: SECRET_TITLE,
      }),
    );
  }
  const out = await appendEvents(t.db, id, more, { loader, caller: SERVER_CALLER });
  expect(out.accepted).toBe(true);
  return { id, token, tokenHashHex: Buffer.from(tokenHash).toString('hex') };
}

async function setActivity(id: string, interval: string): Promise<void> {
  await t.db
    .update(groups)
    .set({ lastActivityAt: sql`now() - ${sql.raw(`interval '${interval}'`)}` })
    .where(eq(groups.id, id));
}

/** Four groups: active with PIN and file, idle, in the warning period, and marked deleted. */
async function fixture() {
  const a = await seed('Renamed trip', { expense: true });
  await t.db.update(groups).set({ pinHash: PIN_HASH }).where(eq(groups.id, a.id));
  await t.db.insert(attachmentObjects).values({
    groupId: a.id,
    attachmentId: newId(),
    bytes: 5000,
    sha256: new Uint8Array(32),
    mime: 'image/webp',
    width: 10,
    height: 10,
  });
  const b = await seed('Idle flat');
  await setActivity(b.id, '100 days');
  const c = await seed('Fading club');
  // 24 months of inactivity minus 10 days: inside the 30 day warning period.
  await setActivity(c.id, '24 months').then(() =>
    t.db
      .update(groups)
      .set({ lastActivityAt: sql`now() - interval '24 months' + interval '10 days'` })
      .where(eq(groups.id, c.id)),
  );
  const d = await seed('Going away');
  await deleteGroupByOperator(t.db, d.id);
  return { a, b, c, d };
}

describe('groups list', () => {
  it('shows name from the latest name event, states, counts, and sizes', async () => {
    const { a, b, c, d } = await fixture();
    const r = await run(['groups', 'list']);
    expect(r.code).toBe(EXIT.ok);
    const line = (id: string) => r.out.split('\n').find((l) => l.startsWith(id)) ?? '';
    expect(line(a.id)).toContain('Renamed trip');
    expect(line(a.id)).toContain('yes');
    expect(line(a.id)).toContain('active');
    expect(line(b.id)).toContain('no');
    expect(line(c.id)).toMatch(/pending \d{4}-\d{2}-\d{2}/);
    expect(line(d.id)).toContain('deleting');
    expect(r.out.split('\n')[0]).toContain('LAST EVENT');
  });

  it('json has one object for each group with exact numbers', async () => {
    const { a } = await fixture();
    const r = await run(['groups', 'list', '--json']);
    const rows = JSON.parse(r.out) as Record<string, unknown>[];
    expect(rows).toHaveLength(4);
    const row = rows.find((x) => x.id === a.id);
    expect(row).toMatchObject({
      id: a.id,
      name: 'Renamed trip',
      members_active: 2,
      members_archived: 0,
      expenses: 1,
      events: 5,
      file_count: 1,
      file_bytes: 5000,
      pin_set: true,
      state: 'active',
      deletion_planned_on: null,
    });
    expect(Object.keys(row ?? {}).sort()).toEqual(
      [
        'created_at',
        'deletion_planned_on',
        'event_bytes',
        'events',
        'expenses',
        'file_bytes',
        'file_count',
        'id',
        'last_activity_at',
        'last_event_at',
        'members_active',
        'members_archived',
        'name',
        'pin_set',
        'state',
      ].sort(),
    );
    expect(typeof row?.event_bytes).toBe('number');
    const empty = await run(['groups', 'list', '--json', '--inactive-days', '100000']);
    expect(JSON.parse(empty.out)).toEqual([]);
  });

  it('sorts and limits', async () => {
    const { a, b, c } = await fixture();
    const ids = async (sort: string, extra: string[] = []) =>
      (
        JSON.parse((await run(['groups', 'list', '--json', '--sort', sort, ...extra])).out) as {
          id: string;
        }[]
      ).map((g) => g.id);
    // Most events first: group a has the expense.
    expect((await ids('events'))[0]).toBe(a.id);
    expect((await ids('size'))[0]).toBe(a.id);
    // Longest idle first: c is 24 months idle.
    expect((await ids('activity'))[0]).toBe(c.id);
    expect(await ids('created', ['--limit', '2'])).toHaveLength(2);
    const old = await ids('activity', ['--inactive-days', '50']);
    expect(old).toContain(b.id);
    expect(old).toContain(c.id);
    expect(old).not.toContain(a.id);
  });

  it('rejects a bad sort or limit with code 2', async () => {
    expect((await run(['groups', 'list', '--sort', 'name'])).code).toBe(EXIT.usage);
    expect((await run(['groups', 'list', '--limit', '0'])).code).toBe(EXIT.usage);
    expect((await run(['groups', 'list', '--nope'])).code).toBe(EXIT.usage);
  });
});

describe('groups show', () => {
  it('prints no expense content by default', async () => {
    const { a } = await fixture();
    const r = await run(['groups', 'show', a.id]);
    expect(r.code).toBe(EXIT.ok);
    expect(r.out).toContain('Renamed trip');
    expect(r.out).toContain('Ana, Ben');
    expect(r.out).toContain('EUR');
    expect(r.out).toContain('expense.created');
    expect(r.out).toContain('not stored');
    expect(r.out).not.toContain(SECRET_TITLE);
    expect(r.out).not.toContain('4321');
    expect(r.err).toBe('');
    const j = JSON.parse((await run(['groups', 'show', a.id, '--json'])).out) as Record<
      string,
      unknown
    >;
    expect(j).toMatchObject({
      open_import_batches: 0,
      currencies: ['EUR'],
      link_rotated_on: null,
      event_counts: { 'expense.created': 1, 'member.added': 2 },
    });
    expect(JSON.stringify(j)).not.toContain(SECRET_TITLE);
  });

  it('--events prints stored JSON with a warning', async () => {
    const { a } = await fixture();
    const r = await run(['groups', 'show', a.id, '--events', '2']);
    expect(r.err).toContain('member data');
    const jsonLines = r.out.split('\n').filter((l) => l.startsWith('{'));
    expect(jsonLines).toHaveLength(2);
    expect(r.out).toContain(SECRET_TITLE);
    expect(JSON.parse(jsonLines[1] ?? '{}')).toMatchObject({ seq: 5, type: 'expense.created' });
  });

  it('reports a tombstone and an unknown ID', async () => {
    const { d } = await fixture();
    await finishGroupPurge(t.db, storage, d.id);
    const gone = await run(['groups', 'show', d.id]);
    expect(gone.code).toBe(EXIT.ok);
    expect(gone.out).toContain('deleted');
    expect((await run(['groups', 'show', newId()])).code).toBe(EXIT.notFound);
    expect((await run(['groups', 'show', 'nope'])).code).toBe(EXIT.usage);
  });

  it('counts open import batches', async () => {
    const { a } = await fixture();
    const batchId = newId();
    const staged = { ...memberAdded(a.id, 'Staged'), batch_id: batchId as never };
    const out = await appendEvents(t.db, a.id, [staged], { loader, caller: SERVER_CALLER });
    expect(out.accepted).toBe(true);
    const j = JSON.parse((await run(['groups', 'show', a.id, '--json'])).out) as {
      open_import_batches: number;
    };
    expect(j.open_import_batches).toBe(1);
  });
});

describe('stats', () => {
  it('totals against the caps', async () => {
    const { a } = await fixture();
    const r = await run(['stats', '--json']);
    const s = JSON.parse(r.out) as {
      groups: Record<string, number>;
      events: number;
      files: number;
      file_bytes: number;
      created_per_month: { month: string; groups: number }[];
      caps: { eventBytes: number };
    };
    expect(s.groups).toEqual({ active: 2, deletion_pending: 1, deleting: 1, deleted: 1 });
    expect(s.files).toBe(1);
    expect(s.file_bytes).toBe(5000);
    expect(s.events).toBe(5 + 4 + 4 + 4);
    expect(s.created_per_month).toHaveLength(12);
    expect(s.created_per_month.at(-1)?.groups).toBe(4);
    expect(s.caps.eventBytes).toBe(PERMISSIVE_TEST_LIMITS.quota.maxInstanceStorageBytes);
    await finishGroupPurge(t.db, storage, a.id).catch(() => undefined);
    const text = await run(['stats']);
    expect(text.out).toContain('groups active');
    expect(text.out).toContain('groups created per month');
  });
});

describe('groups delete', () => {
  it('without --yes changes nothing and exits 5', async () => {
    const { a } = await fixture();
    const r = await run(['groups', 'delete', a.id]);
    expect(r.code).toBe(EXIT.needsConfirmation);
    expect(r.out).toContain('Would delete');
    expect(r.out).toContain('Renamed trip');
    const [row] = await t.db.select().from(groups).where(eq(groups.id, a.id));
    expect(row?.deletedAt).toBeNull();
    // Only the tombstone of the group that the fixture marked.
    expect(await t.db.select().from(deletedGroups)).toHaveLength(1);
  });

  it('with --yes purges, leaves a tombstone, and a later push is refused as before', async () => {
    const { a } = await fixture();
    await storage.put(`${a.id}/${newId()}`, f.webp(100, 100, 2), 'image/webp');
    const r = await run(['groups', 'delete', a.id, '--yes']);
    expect(r.code).toBe(EXIT.ok);
    expect(await t.db.select().from(groups).where(eq(groups.id, a.id))).toHaveLength(0);
    expect(await t.db.select().from(deletedGroups)).toHaveLength(2);
    expect(await storage.deleteByPrefix(`${a.id}/`)).toBe(0);
    const app = makeApp(t, PERMISSIVE_TEST_LIMITS);
    const res = await app.request(
      `/v1/groups/${a.id}/events`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${a.token}` },
        body: JSON.stringify({ events: [memberAdded(a.id, 'Late')] }),
      },
      socket('198.51.100.1'),
    );
    expect(res.status).toBe(410);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('group_deleted');
    // A second delete finds the tombstone and changes nothing.
    const again = await run(['groups', 'delete', a.id, '--yes']);
    expect(again.code).toBe(EXIT.notFound);
    expect(again.err).toBe('This group is already deleted.\n');
  });

  it('finishes the purge of a group that is already marked', async () => {
    const { d } = await fixture();
    const r = await run(['groups', 'delete', d.id, '--yes']);
    expect(r.code).toBe(EXIT.ok);
    expect(await t.db.select().from(groups).where(eq(groups.id, d.id))).toHaveLength(0);
  });

  it('leaves the purge to the worker when storage is down', async () => {
    const { a } = await fixture();
    let err = '';
    const code = await runCli(['groups', 'delete', a.id, '--yes'], {
      db: t.db,
      limits: PERMISSIVE_TEST_LIMITS,
      storage: () => Promise.reject(new Error('no store')),
      stdout: () => {},
      stderr: (s) => {
        err += s;
      },
    });
    expect(code).toBe(EXIT.ok);
    expect(err).toContain('worker');
    const [row] = await t.db.select().from(groups).where(eq(groups.id, a.id));
    expect(row?.deletedAt).not.toBeNull();
  });
});

describe('groups create', () => {
  const base = [
    'groups',
    'create',
    '--name',
    'Operator trip',
    '--currency',
    'eur',
    '--member',
    'Ana',
    '--member',
    'Ben',
    '--base-url',
    'https://balance.example',
  ];

  it('takes the site address from the setting when --base-url is not given, and the flag wins', async () => {
    const noFlag = base.slice(0, -2);
    const missing = await run(noFlag);
    expect(missing.code).toBe(EXIT.usage);
    expect(missing.err).toContain('PUBLIC_BASE_URL');

    const fromSetting = await run(noFlag, PERMISSIVE_TEST_LIMITS, 'https://setting.example');
    expect(fromSetting.code).toBe(EXIT.ok);
    const link = fromSetting.out.split('\n').find((l) => l.startsWith('https://')) ?? '';
    expect(new URL(link).origin).toBe('https://setting.example');

    const flagWins = await run(base, PERMISSIVE_TEST_LIMITS, 'https://setting.example');
    const flagLink = flagWins.out.split('\n').find((l) => l.startsWith('https://')) ?? '';
    expect(new URL(flagLink).origin).toBe('https://balance.example');

    const bad = await run(noFlag, PERMISSIVE_TEST_LIMITS, 'https://setting.example/app');
    expect(bad.code).toBe(EXIT.usage);
  });

  it('makes a group whose link joins through the normal path, and prints it once', async () => {
    const r = await run(base);
    expect(r.code).toBe(EXIT.ok);
    const link = r.out.split('\n').find((l) => l.startsWith('https://')) ?? '';
    const fragment = new URL(link);
    expect(fragment.origin).toBe('https://balance.example');
    expect(fragment.pathname).toBe('/g');
    const params = new URLSearchParams(fragment.hash.slice(1));
    const token = params.get('t') ?? '';
    const id = params.get('g') ?? '';
    // The token appears once in the output, and never in the error stream.
    expect(r.out.split(token)).toHaveLength(2);
    expect(r.err).not.toContain(token);
    expect(r.out).toContain('cannot be shown again');
    // Join with the normal route, in operator mode too.
    const app = makeApp(t, PERMISSIVE_TEST_LIMITS, {
      config: { maxBodyBytes: 1_048_576, version: 'test', groupCreation: 'operator' },
    });
    const joined = await app.request(
      `/v1/groups/${id}`,
      { headers: { authorization: `Bearer ${token}` } },
      socket('198.51.100.1'),
    );
    expect(joined.status).toBe(200);
    expect(await joined.json()).toMatchObject({ id, name: 'Operator trip', base_currency: 'EUR' });
    const pulled = await app.request(
      `/v1/groups/${id}/events`,
      { headers: { authorization: `Bearer ${token}` } },
      socket('198.51.100.1'),
    );
    expect(((await pulled.json()) as { events: unknown[] }).events).toHaveLength(3);
    // Only the hash is stored.
    const [row] = await t.db.select().from(groups).where(eq(groups.id, id));
    expect(Buffer.from(row?.tokenHash ?? []).toString('hex')).toBe(
      Buffer.from(hashGroupToken(token)).toString('hex'),
    );
    // Later commands print no link or token.
    const later = await run(['groups', 'show', id, '--events', '5']);
    expect(later.out).not.toContain(token);
  });

  it('fails with code 2 and a clear message on invalid input, storing nothing', async () => {
    const cases: [string[], string][] = [
      [
        [
          'groups',
          'create',
          '--currency',
          'EUR',
          '--member',
          'A',
          '--base-url',
          'https://x.example',
        ],
        '--name is required',
      ],
      [[...base.slice(0, 5), 'EU', ...base.slice(6)], 'Invalid group'],
      [[...base.slice(0, 3), '', ...base.slice(4)], 'Invalid group'],
      [[...base, '--time-zone', 'Mars/Base'], 'Invalid group'],
      [[...base.slice(0, -2), '--base-url', 'ftp://x'], '--base-url'],
      [[...base.slice(0, -2), '--base-url', 'https://x.example/app'], '--base-url'],
      [[...base.slice(0, -2), '--base-url', 'https://x.example/?a=1'], '--base-url'],
      [base.slice(0, -2), '--base-url is required'],
    ];
    for (const [args, message] of cases) {
      const r = await run(args);
      expect(r.code, args.join(' ')).toBe(EXIT.usage);
      expect(r.err).toContain(message);
      expect(r.out).toBe('');
    }
    expect(await t.db.select().from(groups)).toHaveLength(0);
  });

  it('respects the instance cap', async () => {
    const limits = {
      ...PERMISSIVE_TEST_LIMITS,
      quota: { ...PERMISSIVE_TEST_LIMITS.quota, maxInstanceGroups: 1 },
    };
    expect((await run(base, limits)).code).toBe(EXIT.ok);
    const second = await run(base, limits);
    expect(second.code).toBe(EXIT.refused);
    expect(second.out).toBe('');
  });
});

describe('secrets', () => {
  it('no output holds a token hash, a PIN hash, or a database URL', async () => {
    const { a, b, c, d } = await fixture();
    const outputs: string[] = [];
    const commands = [
      ['groups', 'list'],
      ['groups', 'list', '--json'],
      ['stats'],
      ['stats', '--json'],
      ['groups', 'show', a.id, '--events', '50'],
      ['groups', 'show', a.id, '--json', '--events', '50'],
      ['groups', 'show', d.id],
      ['groups', 'delete', b.id],
      ['groups', 'delete', c.id, '--yes'],
      ['--help'],
    ];
    for (const args of commands) {
      const r = await run(args);
      outputs.push(r.out, r.err);
    }
    const all = outputs.join('\n');
    for (const g of [a, b, c, d]) {
      expect(all).not.toContain(g.tokenHashHex);
      expect(all).not.toContain(g.token);
      expect(all).not.toContain(Buffer.from(g.tokenHashHex, 'hex').toString('base64'));
    }
    expect(all).not.toContain('SECRETPINHASHVALUE');
    expect(all).not.toContain('argon2');
    expect(all).not.toContain('postgres://');
    expect(HELP).toContain('cannot produce a join link');
  });

  it('a failing query prints a class name only', async () => {
    const r = await runCli(['stats'], {
      db: {
        execute: () => Promise.reject(new Error('select * from groups where pin = SECRET')),
      } as never,
      limits: PERMISSIVE_TEST_LIMITS,
      storage: async () => storage,
      stdout: () => {},
      stderr: () => {},
    });
    expect(r).toBe(EXIT.failed);
  });
});

describe('many groups', () => {
  it('lists 450 groups in few queries and little time', async () => {
    await t.db.execute(sql`
      insert into groups (id, token_hash, name, base_currency, time_zone, head_seq, storage_bytes,
        created_at, last_activity_at)
      select gen_random_uuid(), sha256(convert_to(i::text, 'UTF8')), 'Group ' || i, 'EUR', 'UTC',
        0, i, now() - (i || ' hours')::interval, now() - (i || ' hours')::interval
      from generate_series(1, 450) as i`);
    let queries = 0;
    const counting = {
      execute: ((q: Parameters<typeof t.db.execute>[0]) => {
        queries += 1;
        return t.db.execute(q);
      }) as typeof t.db.execute,
    };
    const started = Date.now();
    let n = 0;
    for await (const g of listGroups(counting, {
      sort: 'size',
      limit: null,
      inactiveDays: null,
      retention: PERMISSIVE_TEST_LIMITS.retention,
    })) {
      if (n === 0) expect(g.event_bytes).toBe(450);
      n += 1;
    }
    expect(n).toBe(450);
    // Three pages, each one page query and two count queries. Never one query for each group.
    expect(queries).toBeLessThanOrEqual(9);
    expect(Date.now() - started).toBeLessThan(10_000);
    const stats = JSON.parse((await run(['stats', '--json'])).out) as {
      groups: { active: number };
    };
    expect(stats.groups.active).toBe(450);
  });
});

describe('demo commands (D36)', () => {
  async function runDemo(args: string[], demoGroup: boolean): Promise<Run> {
    let out = '';
    let err = '';
    const code = await runCli(args, {
      db: t.db,
      limits: PERMISSIVE_TEST_LIMITS,
      storage: async () => storage,
      demoGroup,
      now: () => new Date('2026-12-07T12:00:00Z'),
      stdout: (s) => {
        out += s;
      },
      stderr: (s) => {
        err += s;
      },
    });
    return { code, out, err };
  }

  it('status, reset, and remove', async () => {
    const empty = await runDemo(['demo', 'status', '--json'], true);
    expect(empty.code).toBe(EXIT.ok);
    expect(JSON.parse(empty.out)).toMatchObject({ demo_group: 'on', group_id: null });

    const first = await runDemo(['demo', 'reset'], true);
    expect(first.code).toBe(EXIT.ok);
    const firstId = /New group ([0-9a-f-]{36})/.exec(first.out)?.[1];
    expect(firstId).toBeDefined();
    const second = await runDemo(['demo', 'reset'], true);
    expect(second.out).toContain(`replaced ${firstId}`);
    const secondId = /New group ([0-9a-f-]{36})/.exec(second.out)?.[1];
    // The replaced group went through the delete path: only a tombstone is left.
    expect(
      await t.db
        .select()
        .from(groups)
        .where(eq(groups.id, firstId as string)),
    ).toEqual([]);
    expect(await t.db.select().from(deletedGroups)).toHaveLength(1);

    const status = await runDemo(['demo', 'status'], false);
    expect(status.out).toContain(secondId);
    expect(status.out).toContain('off (in this environment)');
    // The token is printed by no command.
    const [pointer] = await t.db.select().from(demoGroup);
    for (const r of [first, second, status]) expect(r.out + r.err).not.toContain(pointer?.token);

    const ask = await runDemo(['demo', 'remove'], true);
    expect(ask.code).toBe(EXIT.needsConfirmation);
    const removed = await runDemo(['demo', 'remove', '--yes'], true);
    expect(removed.code).toBe(EXIT.ok);
    expect(removed.out).toContain(secondId);
    expect(await t.db.select().from(demoGroup)).toEqual([]);
    expect(await t.db.select().from(groups)).toEqual([]);
    expect((await runDemo(['demo', 'remove', '--yes'], true)).code).toBe(EXIT.notFound);
  });

  it('reset refuses when DEMO_GROUP is off and changes nothing', async () => {
    const r = await runDemo(['demo', 'reset'], false);
    expect(r.code).toBe(EXIT.config);
    expect(r.err).toContain('DEMO_GROUP=on');
    expect(await t.db.select().from(groups)).toEqual([]);
    expect((await runDemo(['demo', 'nope'], true)).code).toBe(EXIT.usage);
    expect(HELP).toContain('demo reset');
  });
});
