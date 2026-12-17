import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BillReading } from '@balance/receipt-reader';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { updateRecurring } from '../src/features/recurring';
import { loadState } from '../src/group/local';
import { en } from '../src/i18n/en';
import { outboxEvents } from './expenses-support';
import { resetAll } from './helpers';
import { postRun, saveBill, seedFlat, type Flat } from './recurring-support';

/*
 * Check the bill (17 Dec): a supplier's bill read from a PDF and put on the runs of a varying
 * bill. The PDF reader itself is tested in the receipt reader; here it gives a made-up reading.
 */

const reading = vi.hoisted(() => ({ current: null as BillReading | null }));
vi.mock('../src/features/bill-check/read', () => ({
  readBillFile: () =>
    Promise.resolve(
      reading.current === null
        ? { kind: 'failed', reason: 'no_text' }
        : { kind: 'ok', reading: reading.current },
    ),
}));

const s = en.billCheck;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-20T12:00:00.000Z'));
});

afterEach(async () => {
  vi.useRealTimers();
  reading.current = null;
  await resetAll();
});

/** A varying bill with real runs on 15 Oct and 15 Nov and an estimate run on 15 Dec. */
async function estimateRun(g: Flat): Promise<{ billId: string; runId: string }> {
  const billId = await saveBill(g, { anchor_date: '2026-10-15' });
  await postRun(g, billId, '2026-10-15');
  await postRun(g, billId, '2026-11-15');
  const bill = (await loadState(g.groupId)).recurring[billId];
  if (bill === undefined) throw new Error('no bill');
  await updateRecurring(g.who, billId, bill.version, { ...bill.data, varies: true });
  await postRun(g, billId, '2026-12-15');
  const run = Object.values((await loadState(g.groupId)).expenses).find(
    (e) => e.data.occurrence_date === '2026-12-15',
  );
  if (run === undefined) throw new Error('no run');
  return { billId, runId: run.id };
}

/** A bill of 15 Dec for the month before it, with a credit for the month before that. */
function billOfDecember(): BillReading {
  return {
    period: { from: '2026-11-15', to: '2026-12-14' },
    lines: [
      {
        kind: 'charge',
        amount: 95000,
        from: '2026-11-15',
        to: '2026-12-14',
        label: 'Rent',
        source: 1,
      },
      {
        kind: 'credit',
        amount: 3000,
        from: '2026-10-15',
        to: '2026-11-14',
        label: 'Refund of a fee',
        source: 2,
      },
    ],
    payments: [{ on: '2026-12-01', amount: 92000 }],
    total: 92000,
    check: 'adds-up',
  };
}

async function openWithBill(runId: string) {
  const router = createMemoryRouter(routes, { initialEntries: [`/expenses/${runId}/bill`] });
  render(<App router={router} />);
  const input = await screen.findByLabelText(s.fileLabel, { selector: 'input' });
  await userEvent.upload(input, new File(['%PDF'], 'bill-dec.pdf', { type: 'application/pdf' }));
  return router;
}

describe('Check the bill', () => {
  it('replaces the estimate, spreads a credit onto the month it is for, and saves the runs', async () => {
    const g = await seedFlat();
    const { runId } = await estimateRun(g);
    reading.current = billOfDecember();
    const router = await openWithBill(runId);
    expect(await screen.findByText(s.addsUp('£ 920.00'))).toBeVisible();
    const changes = screen.getByRole('region', { name: new RegExp(s.changesTitle, 'i') });
    expect(within(changes).getByText(s.replaces)).toBeVisible();
    expect(within(changes).getByText(s.change('-£ 30.00'))).toBeVisible();
    expect(screen.getByText('£ 920.00', { selector: '.split-line__amount' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: s.save(2) }));
    await vi.waitFor(async () => {
      const updates = (await outboxEvents()).filter((e) => e.type === 'expense.updated');
      expect(updates.map((e) => (e.payload as { amount: number }).amount).sort()).toEqual([
        87000, 95000,
      ]);
      expect(updates.some((e) => 'estimate' in (e.payload as object))).toBe(false);
    });
    expect(router.state.location.pathname).toBe(`/expenses/${runId}`);
  });

  it('holds Save while a fixed line no longer adds up, unless Save anyway', async () => {
    const g = await seedFlat();
    const { runId } = await estimateRun(g);
    reading.current = billOfDecember();
    await openWithBill(runId);
    await userEvent.click(await screen.findByRole('button', { name: /Rent/ }));
    const amount = await screen.findByLabelText(s.line.amount, { selector: 'input' });
    await userEvent.clear(amount);
    await userEvent.type(amount, '940.00');
    await userEvent.click(screen.getByRole('button', { name: s.line.done }));
    expect(await screen.findByText(s.differs('£ 910.00', '£ 920.00'))).toBeVisible();
    expect(screen.getByRole('button', { name: s.save(2) })).toBeDisabled();
    expect(screen.getByRole('button', { name: s.saveAnyway })).toBeEnabled();
  });

  it('says when a PDF has no lines to read', async () => {
    const g = await seedFlat();
    const { runId } = await estimateRun(g);
    await openWithBill(runId);
    expect(await screen.findByText(s.failed.no_text)).toBeVisible();
  });
});
