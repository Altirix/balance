import fc from 'fast-check';
import { allocate, type ProjectionState } from '../../src/index';
import {
  body,
  expensePayload,
  flatGroup,
  KIND,
  LogBuilder,
  memberPayload,
  rollbackBody,
  settlementPayload,
  uid,
} from './builders';
import { presetPayload } from './fixture';

/** One random step. The interpreter maps it to a valid event, or skips it. */
export interface Step {
  readonly op: number;
  readonly a: number;
  readonly b: number;
  readonly amount: number;
  readonly flag: boolean;
}

/** Random steps for a log of up to `max` events after the setup. */
export function steps(max = 30): fc.Arbitrary<Step[]> {
  return fc.array(
    fc.record({
      op: fc.nat({ max: 15 }),
      a: fc.nat({ max: 1000 }),
      b: fc.nat({ max: 1000 }),
      amount: fc.integer({ min: -50_000, max: 50_000 }),
      flag: fc.boolean(),
    }),
    { minLength: Math.min(8, max), maxLength: max, size: 'medium' },
  );
}

function pick<T>(items: readonly T[], n: number): T | undefined {
  return items.length === 0 ? undefined : items[n % items.length];
}

/** Splits `amount` equally over `ids` as the equal method does (D10), so shares match the split. */
function evenShares(amount: number, ids: readonly string[]): [string, number][] {
  const parts = allocate(
    amount,
    ids,
    ids.map(() => 1),
  );
  return ids.map((id, i) => [id, parts[i] as number]);
}

/** Foreign-currency expense with a provisional rate `rate` (integer factor). */
function foreignExpense(amount: number, payer: string, ids: readonly string[], rate: number) {
  const shares = evenShares(amount, ids);
  return expensePayload(amount, payer, shares, {
    currency: 'USD',
    rate: String(rate),
    rate_source: 'provisional',
    base_amount: amount * rate,
    payers: [{ member_id: payer, amount, base_amount: amount * rate }],
    shares: shares.map(([member_id, a]) => ({ member_id, amount: a, base_amount: a * rate })),
  });
}

/** Builds a valid log from random steps. `onState` sees every state the fold makes. */
export function runProgram(
  program: readonly Step[],
  onState: (state: ProjectionState) => void = () => {},
): LogBuilder {
  const { log } = flatGroup();
  let counter = 0;
  const fresh = (kind: number) => uid(kind, 10_000 + ++counter);
  const add: LogBuilder['add'] = (id, b, o) => {
    const stored = log.add(id, b, o);
    onState(log.state);
    return stored;
  };
  onState(log.state);
  /** Import batches with staged events and no commit yet. */
  const open: { batchId: string; member: string; count: number }[] = [];

  for (const s of program) {
    const st = log.state;
    const members = Object.keys(st.members);
    const expenses = Object.keys(st.expenses);
    const settlements = Object.keys(st.settlements);
    const amount = s.amount === 0 ? 1 : s.amount;
    const payer = pick(members, s.a) ?? '';
    const participants = members.filter(
      (_, i) => (i + s.b) % 2 === 0 || i === s.b % members.length,
    );
    const stale = s.flag ? { baseVersion: 1 } : {};
    switch (s.op) {
      case 0:
        add(fresh(KIND.member), body('member.added', memberPayload(`M${counter}`)));
        break;
      case 1: {
        // Some expenses claim a recurring run (I13); a claimed run is skipped, never sent twice.
        const bill = uid(KIND.entity, 9_000 + (s.b % 2));
        const date = `2026-01-1${s.a % 3}`;
        const run =
          !s.flag && s.a % 4 === 0 && st.occurrences[`${bill}:${date}`] === undefined
            ? { recurring_bill_id: bill, occurrence_date: date }
            : {};
        add(
          fresh(KIND.entity),
          body(
            'expense.created',
            s.flag
              ? foreignExpense(amount, payer, participants, 2)
              : expensePayload(amount, payer, evenShares(amount, participants), run),
          ),
        );
        break;
      }
      case 2: {
        const e = pick(expenses, s.b);
        if (e)
          add(
            e,
            body(
              'expense.updated',
              expensePayload(amount, payer, evenShares(amount, participants)),
            ),
            stale,
          );
        break;
      }
      case 3:
      case 4: {
        const e = pick(expenses, s.b);
        if (e) add(e, body(s.op === 3 ? 'expense.deleted' : 'expense.restored'), stale);
        break;
      }
      case 5: {
        const to = pick(
          members.filter((m) => m !== payer),
          s.b,
        );
        const plain = settlementPayload(payer, to ?? '', Math.abs(amount));
        const foreign = {
          ...plain,
          currency: 'USD',
          rate: '2',
          rate_source: 'provisional',
          base_amount: plain.amount * 2,
        };
        if (to) add(fresh(KIND.entity), body('settlement.created', s.flag ? foreign : plain));
        break;
      }
      case 6: {
        const id = pick(settlements, s.b);
        const rec = id === undefined ? undefined : st.settlements[id];
        const to = pick(
          members.filter((m) => m !== payer),
          s.b,
        );
        if (id && rec && !rec.deleted && to) {
          add(
            id,
            body('settlement.updated', settlementPayload(payer, to, Math.abs(amount))),
            stale,
          );
        }
        break;
      }
      case 7: {
        const id = pick(settlements, s.b);
        if (id)
          add(id, body(st.settlements[id]?.deleted ? 'settlement.restored' : 'settlement.deleted'));
        break;
      }
      case 8:
      case 9: {
        const ids = [...expenses, ...settlements, ...members];
        const id = pick(ids, s.b);
        if (id === undefined) break;
        const type = st.expenses[id] ? 'expense' : st.settlements[id] ? 'settlement' : 'member';
        const target = pick(
          (st.history[id] ?? []).filter((r) => r.direct),
          s.a,
        );
        if (target) add(id, rollbackBody(type, target.record.lastEventId), stale);
        break;
      }
      case 10: {
        const m = pick(members, s.b);
        if (m && s.flag) add(m, body('member.archived', { reason: 'manual' }));
        else if (m) add(m, body('member.updated', { name: `N${s.a}`, payment_handles: [] }));
        break;
      }
      case 11: {
        const batchId = fresh(KIND.batch);
        const m = fresh(KIND.member);
        const opts = { batchId };
        if (s.flag && open.length < 2) {
          // An import over several pushes: the first part now, the rest and the commit later.
          add(m, body('member.added', memberPayload(`Imp${counter}`)), opts);
          open.push({ batchId, member: m, count: 1 });
          break;
        }
        add(m, body('member.added', memberPayload(`Imp${counter}`)), opts);
        const count = 1 + (s.a % 3);
        for (let i = 1; i < count; i++) {
          add(
            fresh(KIND.entity),
            body('expense.created', expensePayload(amount, m, evenShares(amount, [m, payer]))),
            opts,
          );
        }
        add(
          batchId,
          body('import.committed', {
            source: 'splitwise',
            file_sha256: 'f'.repeat(64),
            event_count: count,
          }),
          opts,
        );
        break;
      }
      case 12: {
        const part = s.flag ? pick(open, s.b) : undefined;
        if (part !== undefined) {
          const opts = { batchId: part.batchId };
          if (s.a % 3 === 0) {
            // Abandoned import: the rollback closes the open batch.
            open.splice(open.indexOf(part), 1);
            add(part.batchId, body('batch.rolled_back', { target_batch_id: part.batchId }));
          } else if (s.a % 3 === 1) {
            add(
              fresh(KIND.entity),
              body(
                'expense.created',
                expensePayload(amount, part.member, evenShares(amount, [part.member])),
              ),
              opts,
            );
            part.count += 1;
          } else {
            open.splice(open.indexOf(part), 1);
            add(
              part.batchId,
              body('import.committed', {
                source: 'splitwise',
                file_sha256: 'f'.repeat(64),
                event_count: part.count,
              }),
              opts,
            );
          }
          break;
        }
        const batch = pick(Object.keys(st.batches), s.b);
        if (batch) add(batch, body('batch.rolled_back', { target_batch_id: batch }));
        break;
      }
      case 13: {
        const sid = s.flag ? pick(settlements, s.b) : undefined;
        const srec = sid === undefined ? undefined : st.settlements[sid];
        if (sid && srec) {
          // Settled on 2026-01-20: a rate date in its look-back window. Some are stale (D13).
          const confirm = { rate: '3', rate_date: '2026-01-16', base_amount: srec.data.amount * 3 };
          const old = s.a % 3 === 0 ? { baseVersion: Math.max(0, srec.version - 1) } : {};
          add(sid, body('settlement.rate_confirmed', confirm), old);
          break;
        }
        const e = pick(expenses, s.b);
        const rec = e === undefined ? undefined : st.expenses[e];
        if (e && rec) {
          const base = (lines: readonly { member_id: string; amount: number }[]) =>
            lines.map((l) => ({ member_id: l.member_id, base_amount: l.amount * 3 }));
          add(
            e,
            body('expense.rate_confirmed', {
              rate: '3',
              // Dated 2026-01-10 (a Saturday): Friday's rate, in the look-back window.
              ...(s.a % 2 === 0 ? { rate_date: '2026-01-09' } : {}),
              base_amount: rec.data.amount * 3,
              payers: base(rec.data.payers),
              shares: base(rec.data.shares),
            }),
            s.b % 3 === 0 ? { baseVersion: Math.max(0, rec.version - 1) } : {},
          );
        }
        break;
      }
      case 14: {
        const other = pick(
          members.filter((m) => m !== payer),
          s.b,
        );
        if (other) add(fresh(KIND.entity), body('preset.created', presetPayload(payer, other)));
        break;
      }
      default: {
        const p = pick(Object.keys(st.presets), s.b);
        if (p) add(p, body('preset.deleted'));
        break;
      }
    }
  }
  return log;
}
