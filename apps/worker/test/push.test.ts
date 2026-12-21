import { createECDH } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { newId, type PushKind } from '@balance/schema';
import { createFoldingStateLoader, groups, pushSubscriptions, silentLog } from '@balance/api/store';
import { eq } from 'drizzle-orm';
import { encryptFor } from '../src/push/encrypt';
import { createPushJob } from '../src/push/job';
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

/** Runs the job; `sent` holds each message under the endpoint it went to. */
const run = () =>
  createPushJob({
    db: t.db,
    loader: createFoldingStateLoader(),
    log: silentLog,
    send: async (device, message) => {
      sent.push({ to: device.endpoint, message: message as PushMessage });
      return answer;
    },
  }).run();

async function subscribe(memberId: string, name: string, kinds: PushKind[]): Promise<void> {
  const [group] = await t.db.select().from(groups).where(eq(groups.id, g.groupId));
  await t.db.insert(pushSubscriptions).values({
    groupId: g.groupId,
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
async function addExpense(author = g.ana, title = 'Groceries', shares = [g.ana, g.ben, g.cleo]) {
  const id = newId();
  const amount = 1600 * shares.length;
  const event = memberEvent(
    g.groupId,
    author,
    { type: 'expense.created', entity_type: 'expense', entity_id: id },
    {
      title,
      note: null,
      expense_date: '2026-12-01',
      category_id: newId(),
      currency: 'EUR',
      amount,
      rate: '1',
      rate_source: 'manual',
      base_amount: amount,
      payers: [{ member_id: g.ana, amount, base_amount: amount }],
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

    expect(sent.map((s) => s.message.body)).toEqual(['2 new expenses and payments.']);
  });

  it.each([
    ['the member who added it', () => addExpense(g.ben)],
    ['a member with no part in it', () => addExpense(g.ana, 'Taxi', [g.ana, g.cleo])],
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

  it('sends nothing when nothing is owed', async () => {
    await subscribe(g.ben, 'ben', ['reminders']);
    await ask();

    await run();

    expect(sent).toEqual([]);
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
