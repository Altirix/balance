import fc from 'fast-check';
import { DEFAULT_CATEGORIES, categoryById } from '@balance/schema';
import {
  allocate,
  budgetIdFor,
  itemNameIdFor,
  categoryParentProblem,
  liveRefunds,
  planRefund,
  refundLinkViolations,
  refundStatus,
  type CategoryRecord,
  type ProjectionState,
} from '../../src/index';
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
import { commentPayload, presetPayload } from './fixture';
import { referenceReceipt } from '../support/reference-receipt';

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
      op: fc.nat({ max: 23 }),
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

/**
 * The date of a step's expense, 10 to 16 January. The dates differ within a log, so a reader that
 * mixes up "today", an expense's date and its original's shows (2026-01-09 stays a valid rate
 * date for all of them).
 */
const dateOf = (step: Step) => ({ expense_date: `2026-01-1${step.b % 7}` });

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

/**
 * Item-split receipt of 1 to 3 lines. Lines are assigned to `ids` by `mask` (bit i set:
 * line i has member i), so some lines may be open. Open receipt: shares are the payer line (I21).
 * With `rate`, the receipt is in USD with a provisional integer rate.
 * `taxed` (04 section 3.11): 0 no tax fields (the old shape), 1 lines coded A (20%) and Z (0%)
 * with tax on top, 2 the same plus untyped tax, 3 the same with prices that include the tax.
 * Shares of a complete receipt come from the plain reference, so the fold checks them.
 * `pictures` (02 Architecture 13.5): 0 no receipt pictures (the old shape), 1 to 3 that many kept
 * pictures, with a position on each line but the last and a coupon box on the first. Positions
 * are display data: the shares above never read them.
 * `fee` (04 Algorithms 3.16, I26): 0 no service (the old shape), 1 a service with no rule (in
 * proportion), 2 a service split equally, 3 a service that `feePayer` pays alone, 4 two named
 * fees (a delivery fee split equally, then a service charge `feePayer` pays alone, or in
 * proportion without one). The fee payer may have no line, so the rule adds a share line for them.
 */
function receiptExpense(
  itemsTotal: number,
  payer: string,
  ids: readonly string[],
  itemIds: readonly string[],
  mask: number,
  rate: number | null,
  taxed: number,
  pictures = 0,
  fee = 0,
  feePayer = '',
) {
  const prices = allocate(
    itemsTotal,
    itemIds.map((id) => id),
    itemIds.map((_, i) => i + 1),
  );
  const codes = itemIds.map((_, i) => (i % 2 === 0 ? 'A' : 'Z'));
  const items = itemIds.map((item_id, i) => {
    const member = ids[i % Math.max(ids.length, 1)];
    const on = (mask >> i) % 2 === 1 && member !== undefined;
    return {
      item_id,
      price: prices[i] as number,
      ...(taxed === 0 ? {} : { tax_code: codes[i] as string }),
      ...(pictures > 0 && (i < itemIds.length - 1 || i === 0)
        ? {
            position: {
              picture: i % pictures,
              box: { x0: 100, y0: 1000 + 600 * i, x1: 9600, y1: 1500 + 600 * i },
              ...(i === 0 ? { coupon: { x0: 100, y0: 1500, x1: 9600, y1: 1700 } } : {}),
            },
          }
        : {}),
      assignees: on ? [{ member_id: member, weight: 1 }] : [],
    };
  });
  const sumA = items.reduce((n, l, i) => n + (codes[i] === 'A' ? l.price : 0), 0);
  const groupA = taxed === 0 || sumA <= 0 ? 0 : Math.floor((sumA * 20) / 100);
  const untyped = taxed === 2 ? 1 + (mask % 5) : 0;
  const tax = groupA + untyped;
  const included = taxed === 3;
  const service = fee === 0 ? 0 : 1 + ((mask * 37) % 500);
  const delivery = fee === 4 ? 1 + (mask % 300) : 0;
  const amount = itemsTotal + (included ? 0 : tax) + service + delivery;
  const fees = [
    { name: 'Delivery', amount: delivery, split: { mode: 'equal' as const } },
    {
      amount: service,
      split:
        feePayer === ''
          ? { mode: 'proportional' as const }
          : { mode: 'member' as const, member_id: feePayer },
    },
  ];
  const rule =
    fee === 2
      ? { service_split: { mode: 'equal' as const } }
      : fee === 3 && feePayer !== ''
        ? { service_split: { mode: 'member' as const, member_id: feePayer } }
        : {};
  const inputs = {
    items,
    discount: 0,
    tax,
    tax_included: included,
    ...(taxed === 0
      ? {}
      : {
          tax_groups: [
            { code: 'A', rate: '20', amount: groupA },
            { code: 'Z', rate: '0', amount: 0 },
          ],
        }),
    ...(fee === 4 ? { fees } : service > 0 ? { service, ...rule } : {}),
    tip: 0,
    ...(pictures > 0
      ? {
          receipt_pictures: Array.from({ length: pictures }, (_, k) => ({
            attachment_id: uid(KIND.entity, 900_000 + mask * 4 + k),
            top: k * 25_000,
          })),
        }
      : {}),
  };
  const open = items.some((l) => l.assignees.length === 0);
  const shares: [string, number][] = open
    ? [[payer, amount]]
    : referenceReceipt(inputs).shares.map((l) => [l.member_id, l.amount]);
  const f = rate ?? 1;
  return expensePayload(amount, payer, shares, {
    split: { method: 'item', inputs },
    shares: shares.map(([member_id, a]) => ({ member_id, amount: a, base_amount: a * f })),
    ...(rate === null
      ? {}
      : {
          currency: 'USD',
          rate: String(rate),
          rate_source: 'provisional',
          base_amount: amount * rate,
          payers: [{ member_id: payer, amount, base_amount: amount * rate }],
        }),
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
    // Refunds and expenses with live refunds (I29) only change through the refund steps (20, 21).
    const linked = (id: string) =>
      st.expenses[id]?.data.refund_of !== undefined || liveRefunds(st, id).length > 0;
    const expenses = Object.keys(st.expenses).filter((id) => !linked(id));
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
              ? { ...foreignExpense(amount, payer, participants, 2), ...dateOf(s) }
              : expensePayload(amount, payer, evenShares(amount, participants), {
                  ...dateOf(s),
                  ...run,
                }),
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
              expensePayload(amount, payer, evenShares(amount, participants), dateOf(s)),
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
        const budgets = Object.keys(st.budgets);
        const categories = Object.keys(st.categories);
        const ids = [...expenses, ...settlements, ...members, ...budgets, ...categories];
        // An expense with refunds is left out above, so its rollback never breaks I29.
        const id = pick(ids, s.b);
        if (id === undefined) break;
        const type = st.expenses[id]
          ? 'expense'
          : st.settlements[id]
            ? 'settlement'
            : st.budgets[id]
              ? 'budget'
              : st.categories[id]
                ? 'category'
                : 'member';
        const target = pick(
          (st.history[id] ?? []).filter((r) => r.direct),
          s.a,
        );
        // An old category state may name a parent that is now a sub-category (I27): skip it.
        const parentOf = (target?.record as CategoryRecord | undefined)?.data.parent_id;
        if (type === 'category' && categoryParentProblem(st, id, parentOf) !== null) break;
        if (target) add(id, rollbackBody(type, target.record.lastEventId), stale);
        break;
      }
      case 10: {
        const m = pick(members, s.b);
        if (m && s.flag && s.a % 2 === 0) add(m, body('member.restored'));
        else if (m && s.flag) add(m, body('member.archived', { reason: 'manual' }));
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
              // Friday's rate, in the look-back window of every date of `dateOf`.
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
      case 15: {
        const p = pick(Object.keys(st.presets), s.b);
        if (p) add(p, body('preset.deleted'));
        break;
      }
      case 16: {
        // A receipt for tap-to-assign: amount above 0, some lines may be open.
        const count = 1 + (s.a % 3);
        const total = Math.max(Math.abs(amount), count);
        const itemIds = Array.from({ length: count }, () => fresh(KIND.item));
        add(
          fresh(KIND.entity),
          body('expense.created', {
            ...receiptExpense(
              total,
              payer,
              participants,
              itemIds,
              s.b,
              s.flag ? 2 : null,
              (s.a >> 2) % 4,
              (s.a >> 4) % 4,
              (s.a >> 6) % 5,
              pick(members, s.b + 1) ?? '',
            ),
            ...dateOf(s),
          }),
        );
        break;
      }
      case 18: {
        // Custom categories: add, rename, re-parent, archive. The parent is none, a default
        // category, or a custom one; a parent that would break I27 is left out (D37).
        const custom = Object.keys(st.categories);
        const c = pick(custom, s.b);
        const choice = (s.a >> 1) % 4;
        const parent =
          choice === 1
            ? categoryById(s.a % 3 === 0 ? 'utilities' : 'transport').entityId
            : choice >= 2
              ? pick(custom, s.a >> 3)
              : undefined;
        const ok = (id: string) => categoryParentProblem(st, id, parent) === null;
        const parentField = parent === undefined ? {} : { parent_id: parent };
        if (c && s.flag) add(c, body('category.archived'), stale);
        else if (c && s.a % 2 === 0) {
          const field = ok(c) ? parentField : {};
          add(c, body('category.updated', { name: `Cat ${s.a}`, icon: 'paw', ...field }), stale);
        } else {
          const id = fresh(KIND.entity);
          const field = ok(id) ? parentField : {};
          add(id, body('category.created', { name: `C${counter}`, icon: 'paw', ...field }));
        }
        break;
      }
      case 19: {
        // Budgets of the group, a default category, or a custom one. Some come from a device that
        // saw no budget yet (base version 0), so two first sets of one scope meet (D07).
        const custom = pick(Object.keys(st.categories), s.a);
        const scope =
          s.b % 3 === 0 ? null : s.b % 3 === 1 ? (DEFAULT_CATEGORIES[0]?.entityId ?? null) : custom;
        if (scope === undefined) break;
        const id = budgetIdFor(st, scope);
        const old = s.a % 3 === 0 ? { baseVersion: 0 } : {};
        if (s.flag && st.budgets[id] !== undefined) add(id, body('budget.cleared'), old);
        else {
          const value = Math.abs(amount);
          add(id, body('budget.set', { category_id: scope, amount: value }), old);
        }
        break;
      }
      case 20: {
        // A refund of a live expense in the group currency: part of what is left, or all of it.
        const originals = Object.keys(st.expenses).filter((id) => {
          const r = refundStatus(st, id);
          return r !== null && r.remaining > 0 && st.expenses[id]?.data.currency === 'EUR';
        });
        const o = pick(originals, s.b);
        const left = o === undefined ? 0 : (refundStatus(st, o)?.remaining ?? 0);
        if (o === undefined || left === 0) break;
        const value = s.flag ? left : 1 + (Math.abs(amount) % left);
        const payload = planRefund(st, o, { amount: value, date: '2026-01-12', note: null });
        add(fresh(KIND.entity), body('expense.created', payload));
        break;
      }
      case 21: {
        // Delete a refund, or restore one when the link rules allow it.
        const refunds = Object.keys(st.expenses).filter(
          (id) => st.expenses[id]?.data.refund_of !== undefined,
        );
        const r = pick(refunds, s.b);
        const rec = r === undefined ? undefined : st.expenses[r];
        if (r === undefined || rec === undefined) break;
        if (!rec.deleted) add(r, body('expense.deleted'));
        else if (refundLinkViolations(st, { ...rec, deleted: false }, rec).length === 0) {
          add(r, body('expense.restored'));
        }
        break;
      }
      case 23: {
        // Item names of a few prints; some come from a device that saw no name yet (D07).
        const printed = `PRNT ${s.a % 4}`;
        const id = itemNameIdFor(st, printed);
        const old = s.a % 3 === 0 ? { baseVersion: 0 } : {};
        if (s.flag && st.itemNames[id] !== undefined) add(id, body('item_name.cleared'), old);
        else add(id, body('item_name.set', { printed_name: printed, name: `Name ${s.b}` }), old);
        break;
      }
      case 22: {
        // Comments: any member writes one, on a deleted expense too; only its writer removes it.
        const live = Object.values(st.comments).filter((c) => !c.removed);
        const c = pick(live, s.b);
        const e = pick(Object.keys(st.expenses), s.a);
        const writer = pick(members, s.b);
        if (s.flag && c !== undefined) {
          add(c.id, body('comment.removed'), { author: c.data.member_id });
        } else if (e !== undefined && writer !== undefined) {
          add(fresh(KIND.entity), body('comment.added', commentPayload(e, writer)), {
            author: writer,
          });
        }
        break;
      }
      default: {
        // Taps from several phones: rows for lines that exist, and now and then a stale line.
        const receipts = expenses.filter((e) => st.expenses[e]?.data.split.method === 'item');
        const e = pick(receipts, s.b);
        const split = e === undefined ? undefined : st.expenses[e]?.data.split;
        if (e === undefined || split?.method !== 'item') break;
        const lines = split.inputs.items.map((l) => l.item_id);
        const rows = [0, 1].slice(0, 1 + (s.a % 2)).map((k) => ({
          item_id: s.flag && k === 1 ? uid(KIND.item, 999_999) : (pick(lines, s.a + k) ?? ''),
          member_id: pick(members, s.b + k) ?? '',
          weight: (s.a + k) % 3,
        }));
        const unique = rows.filter(
          (r, i) =>
            rows.findIndex((o) => o.item_id === r.item_id && o.member_id === r.member_id) === i,
        );
        add(e, body('expense.items_assigned', { assignments: unique }), stale);
        break;
      }
    }
  }
  return log;
}
