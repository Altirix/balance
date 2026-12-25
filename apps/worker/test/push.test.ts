import { createECDH } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { newId, type PushKind } from '@balance/schema';
import { createFoldingStateLoader, groups, pushSubscriptions, silentLog } from '@balance/api/store';
import { eq } from 'drizzle-orm';
import { encryptFor } from '../src/push/encrypt';
import { createPushJob } from '../src/push/job';
import { createReminderJob } from '../src/push/reminders';
import type { PushMessage } from '../src/push/messages';
import type { SendResult } from '../src/push/send';
import { memberEvent, openTestDb, push, seedGroup, type TestDb, type TestGroup } from './helpers';

let t: TestDb;
let g: TestGroup;
let sent: { to: string; message: PushMessage }[];
let answer: SendResult;

beforeEach(async () => {
  t = await openTestDb();
  g = await seedGroup(t.db);
  sent = [];
  answer = 'sent';
}, 60_000);

/** What the jobs run on; `sent` holds each message under the endpoint it went to. */
const jobOptions = () => ({
  db: t.db,
  loader: createFoldingStateLoader(),
  log: silentLog,
  send: async (device: { endpoint: string }, message: object) => {
    sent.push({ to: device.endpoint, message: message as PushMessage });
    return answer;
  },
});
const run = () => createPushJob(jobOptions()).run();

async function subscribe(
  memberId: string,
  name: string,
  kinds: PushKind[],
  groupId = g.groupId,
): Promise<void> {
  const [group] = await t.db.select().from(groups).where(eq(groups.id, groupId));
  await t.db.insert(pushSubscriptions).values({
    groupId,
    endpointHash: new Uint8Array(32).fill(name.charCodeAt(0)),
    endpoint: name,
    p256dh: '',
    auth: '',
    memberId,
    kinds,
    seenSeq: group?.headSeq ?? 0,
  });
}

/** Ana pays €48.00 for all three, €16.00 each. */
async function addExpense(
  author = g.ana,
  title = 'Groceries',
  shares = [g.ana, g.ben, g.cleo],
  date = '2026-12-01',
  payer = g.ana,
) {
  const id = newId();
  const amount = 1600 * shares.length;
  const event = memberEvent(
    g.groupId,
    author,
    { type: 'expense.created', entity_type: 'expense', entity_id: id },
    {
      title,
      note: null,
      expense_date: date,
      category_id: newId(),
      currency: 'EUR',
      amount,
      rate: '1',
      rate_source: 'manual',
      base_amount: amount,
      payers: [{ member_id: payer, amount, base_amount: amount }],
      split: {
        method: 'equal',
        inputs: { participants: shares.map((member_id) => ({ member_id })) },
      },
      shares: shares.map((member_id) => ({ member_id, amount: 1600, base_amount: 1600 })),
      items: [],
      preset_id: null,
      recurring_bill_id: null,
      occurrence_date: null,
    },
  );
  await push(t.db, g.groupId, [event]);
  return id;
}

async function comment(expenseId: string, author: string, text: string): Promise<void> {
  const event = memberEvent(
    g.groupId,
    author,
    { type: 'comment.added', entity_type: 'comment', entity_id: newId() },
    { expense_id: expenseId, member_id: author, written_at: '2026-12-01T12:00:00.000Z', text },
  );
  await push(t.db, g.groupId, [event]);
}

describe('notifications', () => {
  it('tells a member of an expense they share, with their share', async () => {
    await subscribe(g.ben, 'ben', ['expenses']);
    const id = await addExpense();

    await run();

    expect(sent).toEqual([
      {
        to: 'ben',
        message: {
          title: 'Flat 3',
          group: g.groupId,
          body: 'Ana added Groceries, €\u202f48.00. Your share is €\u202f16.00.',
          open: `/expenses/${id}`,
        },
      },
    ]);
  });

  it('tells a member of a comment on an expense they share', async () => {
    const id = await addExpense();
    await subscribe(g.ben, 'ben', ['expenses']);
    await comment(id, g.cleo, 'Was this the big shop?');

    await run();

    expect(sent.map((s) => s.message)).toEqual([
      {
        title: 'Flat 3',
        group: g.groupId,
        body: 'Cleo on Groceries: Was this the big shop?',
        open: `/expenses/${id}`,
      },
    ]);
  });

  it('shortens a long comment', async () => {
    const id = await addExpense();
    await subscribe(g.ben, 'ben', ['expenses']);
    await comment(id, g.cleo, '🧾'.repeat(201));

    await run();

    expect(sent.map((s) => s.message.body)).toEqual([`Cleo on Groceries: ${'🧾'.repeat(200)}…`]);
  });

  it('tells nobody twice', async () => {
    await subscribe(g.ben, 'ben', ['expenses']);
    await addExpense();
    await run();
    sent = [];

    await run();

    expect(sent).toEqual([]);
  });

  it('puts several entries in one message', async () => {
    await subscribe(g.ben, 'ben', ['expenses']);
    await addExpense();
    await addExpense(g.ana, 'Milk');

    await run();

    expect(sent.map((s) => s.message.body)).toEqual(['2 new updates.']);
  });

  it.each([
    ['the member who added it', () => addExpense(g.ben)],
    ['a member with no part in it', () => addExpense(g.ana, 'Taxi', [g.ana, g.cleo])],
    [
      'a comment on an expense they have no part in',
      async () => comment(await addExpense(g.ana, 'Taxi', [g.ana, g.cleo]), g.cleo, 'Late night'),
    ],
  ])('leaves out %s', async (_who, add) => {
    await subscribe(g.ben, 'ben', ['expenses']);
    await add();

    await run();

    expect(sent).toEqual([]);
  });

  it('leaves out a kind that is off', async () => {
    await subscribe(g.ben, 'ben', ['reminders']);
    await addExpense();

    await run();

    expect(sent).toEqual([]);
  });

  it('forgets a device that unsubscribed at its push service', async () => {
    await subscribe(g.ben, 'ben', ['expenses']);
    await addExpense();
    answer = 'gone';

    await run();

    expect(await t.db.select().from(pushSubscriptions)).toEqual([]);
  });
});

describe('reminders to pay', () => {
  const ask = () => t.db.update(pushSubscriptions).set({ remindedBy: g.ana });

  it('says who asks and how much is owed now', async () => {
    await addExpense();
    await subscribe(g.ben, 'ben', ['reminders']);
    await ask();

    await run();
    await run();

    expect(sent.map((s) => s.message)).toEqual([
      {
        title: 'Flat 3',
        group: g.groupId,
        body: 'Ana asks you to pay €\u202f16.00.',
        open: `/group/member/${g.ana}`,
      },
    ]);
  });

  it('leaves out an expense dated in the future', async () => {
    await addExpense();
    await addExpense(g.ana, 'Rent', [g.ana, g.ben], '2099-01-01');
    await subscribe(g.ben, 'ben', ['reminders']);
    await ask();

    await run();

    expect(sent.map((s) => s.message.body)).toEqual(['Ana asks you to pay €\u202f16.00.']);
  });

  it('sends nothing when nothing is owed', async () => {
    await subscribe(g.ben, 'ben', ['reminders']);
    await ask();

    await run();

    expect(sent).toEqual([]);
  });
});

describe('automatic reminders to pay', () => {
  /** Runs the job at a time in Berlin, where the group is, in December: UTC+1. */
  const runAt = (date: string, time = '09:00') =>
    createReminderJob(jobOptions()).run(new Date(`${date}T${time}:00+01:00`));
  const bodies = () => sent.map((s) => `${s.to}: ${s.message.body}`);

  const setReminders = (on: boolean, group = g, version = 1) =>
    push(t.db, group.groupId, [
      memberEvent(
        group.groupId,
        group.ana,
        {
          type: 'group.updated',
          entity_type: 'group',
          entity_id: group.groupId,
          base_version: version,
        },
        { name: 'Flat 3', time_zone: 'Europe/Berlin', pay_reminders: on },
      ),
    ]);

  it('reminds those who owe in the morning, and not the one who is owed', async () => {
    await addExpense();
    await subscribe(g.ana, 'ana', ['reminders']);
    await subscribe(g.ben, 'ben', ['reminders']);
    await setReminders(true);

    await runAt('2026-12-07');

    expect(sent).toEqual([
      {
        to: 'ben',
        message: {
          title: 'Flat 3',
          group: g.groupId,
          body: 'You owe Ana €\u202f16.00.',
          open: `/group/member/${g.ana}`,
        },
      },
    ]);
  });

  it.each([
    ['never turned them on', async () => {}],
    [
      'turned them off again',
      async () => {
        await setReminders(true);
        await setReminders(false, g, 2);
      },
    ],
  ])('sends nothing in a group that %s', async (_what, choose) => {
    await addExpense();
    await subscribe(g.ben, 'ben', ['reminders']);
    await choose();

    await runAt('2026-12-07');

    expect(sent).toEqual([]);
  });

  it('leaves out a device that did not turn on reminders', async () => {
    await addExpense();
    await subscribe(g.ben, 'ben', ['expenses', 'payments']);
    await setReminders(true);

    await runAt('2026-12-07');

    expect(sent).toEqual([]);
  });

  it.each(['08:59', '12:00', '23:00'])('waits for the morning at %s', async (time) => {
    await addExpense();
    await subscribe(g.ben, 'ben', ['reminders']);
    await setReminders(true);

    await runAt('2026-12-07', time);

    expect(sent).toEqual([]);
  });

  it('reminds a member again after a week, on all their devices at once', async () => {
    await addExpense();
    await subscribe(g.ben, 'ben', ['reminders']);
    await setReminders(true);
    await runAt('2026-12-07');
    // A second device does not bring the next reminder forward.
    await subscribe(g.ben, 'tablet', ['reminders']);
    sent = [];

    await runAt('2026-12-07', '09:05');
    await runAt('2026-12-13');
    expect(bodies()).toEqual([]);
    await runAt('2026-12-14');

    expect(bodies().sort()).toEqual([
      'ben: You owe Ana €\u202f16.00.',
      'tablet: You owe Ana €\u202f16.00.',
    ]);
  });

  it('counts a reminder that somebody asked for', async () => {
    await addExpense();
    await subscribe(g.ben, 'ben', ['reminders']);
    await setReminders(true);
    await t.db.update(pushSubscriptions).set({ remindedAt: new Date('2026-12-06T20:00:00+01:00') });

    await runAt('2026-12-07');

    expect(sent).toEqual([]);
  });

  it('gives a device in two groups one reminder a day', async () => {
    const flat = g;
    await addExpense();
    await setReminders(true);
    await subscribe(g.ben, 'ben', ['reminders']);
    g = await seedGroup(t.db);
    await addExpense();
    await setReminders(true);
    await subscribe(g.ben, 'ben', ['reminders']);

    await runAt('2026-12-07');
    expect(sent).toHaveLength(1);
    await runAt('2026-12-08');

    expect(sent.map((s) => s.message.group).sort()).toEqual([flat.groupId, g.groupId].sort());
  });

  it('adds up what a member owes to several people', async () => {
    await addExpense(g.ana, 'Milk', [g.ana, g.ben]);
    await addExpense(g.cleo, 'Taxi', [g.cleo, g.ben], '2026-12-01', g.cleo);
    await subscribe(g.ben, 'ben', ['reminders']);
    await setReminders(true);

    await runAt('2026-12-07');

    expect(sent.map((s) => s.message)).toEqual([
      {
        title: 'Flat 3',
        group: g.groupId,
        body: 'You owe €\u202f32.00 to 2 people.',
        open: '/group',
      },
    ]);
  });
});

describe('message encryption', () => {
  it('matches the example of RFC 8291, appendix A', () => {
    const pair = createECDH('prime256v1');
    pair.setPrivateKey(Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url'));
    const device = {
      p256dh:
        'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
      auth: 'BTBZMqHH6r4Tts7J_aSIgg',
    };

    const body = encryptFor(device, 'When I grow up, I want to be a watermelon', {
      pair,
      salt: Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url'),
    });

    expect(body.toString('base64url')).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });
});
