import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router-dom';
import { MAX_RECEIPT_ASSIGNEE_ENTRIES, newId, type ItemId, type MemberId } from '@balance/schema';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { useAssignController } from '../src/features/receipt-assign/controller';
import { overReceiptLimit, type ItemInputs } from '../src/features/receipt-assign/model';
import { en } from '../src/i18n/en';
import { isolateRtl } from '../src/i18n/rtl';
import { resetAll } from './helpers';
import { seedReceipt } from './receipt-support';

afterEach(() => {
  vi.doUnmock('@balance/schema');
  return resetAll();
});

const s = en.receipt.assign;
const ME = newId() as MemberId;
const row = (item: string, member: string, weight: number) => ({
  item_id: item as ItemId,
  member_id: member as MemberId,
  weight,
});

/** `lines` lines that each hold `perLine` distinct members, so the receipt holds lines * perLine. */
function inputsWith(lines: number, perLine: number): ItemInputs {
  const members = Array.from({ length: perLine }, () => newId() as MemberId);
  return {
    items: Array.from({ length: lines }, () => ({
      item_id: newId() as ItemId,
      price: 100,
      assignees: members.map((member_id) => ({ member_id, weight: 1 })),
    })),
  } as unknown as ItemInputs;
}

describe('overReceiptLimit', () => {
  it('lets a tap through below, and at, the limit', () => {
    const full = inputsWith(MAX_RECEIPT_ASSIGNEE_ENTRIES / 10, 10);
    const empty = { items: [{ item_id: newId() as ItemId, price: 1, assignees: [] }] };
    expect(
      overReceiptLimit(empty as unknown as ItemInputs, [row(empty.items[0]!.item_id, ME, 1)]),
    ).toBe(false);
    const almost = inputsWith(MAX_RECEIPT_ASSIGNEE_ENTRIES - 1, 1);
    const target = almost.items[0]!.item_id;
    expect(overReceiptLimit(almost, [row(target, ME, 1)])).toBe(false);
    expect(full.items).toHaveLength(MAX_RECEIPT_ASSIGNEE_ENTRIES / 10);
  });

  it('refuses a tap that passes the limit', () => {
    const atLimit = inputsWith(MAX_RECEIPT_ASSIGNEE_ENTRIES, 1);
    expect(overReceiptLimit(atLimit, [row(atLimit.items[0]!.item_id, ME, 1)])).toBe(true);
  });

  it('passes removals and new weights, also on a receipt that is over already', () => {
    const over = inputsWith(MAX_RECEIPT_ASSIGNEE_ENTRIES + 5, 1);
    const line = over.items[0]!;
    const who = line.assignees[0]!.member_id;
    expect(overReceiptLimit(over, [row(line.item_id, who, 0)])).toBe(false);
    expect(overReceiptLimit(over, [row(line.item_id, who, 3)])).toBe(false);
    expect(overReceiptLimit(over, [row(line.item_id, ME, 1)])).toBe(true);
  });
});

describe('assign controller over the limit', () => {
  function setup(inputs: ItemInputs) {
    return renderHook(() =>
      useAssignController({
        groupId: newId(),
        authorId: ME,
        expenseId: newId(),
        inputs,
        pendingEventIds: [],
        enabled: true,
        windowMs: 60_000,
      }),
    );
  }

  it('refuses the tap, sets tooLarge and failed, and keeps the lines as they were', () => {
    const inputs = inputsWith(MAX_RECEIPT_ASSIGNEE_ENTRIES, 1);
    const { result } = setup(inputs);
    act(() => result.current.setWeight(inputs.items[0]!.item_id, ME, 1));
    expect(result.current.tooLarge).toBe(true);
    expect(result.current.failed).toBe(true);
    expect(result.current.inputs).toEqual(inputs);
  });

  it('clears the flags with the next tap that is sent', () => {
    const inputs = inputsWith(MAX_RECEIPT_ASSIGNEE_ENTRIES, 1);
    const { result } = setup(inputs);
    const line = inputs.items[0]!;
    act(() => result.current.setWeight(line.item_id, ME, 1));
    expect(result.current.tooLarge).toBe(true);
    act(() => result.current.setWeight(line.item_id, line.assignees[0]!.member_id, 2));
    expect(result.current.tooLarge).toBe(false);
    expect(result.current.failed).toBe(false);
  });

  it('does not set the flag below the limit', () => {
    const inputs = inputsWith(3, 1);
    const { result } = setup(inputs);
    act(() => result.current.setWeight(inputs.items[0]!.item_id, ME, 1));
    expect(result.current.tooLarge).toBe(false);
    expect(result.current.failed).toBe(false);
  });
});

describe('assign screen message', () => {
  it('shows the dedicated message, not the generic one, when a tap is too large', async () => {
    // A tiny limit so that a seeded receipt can reach it.
    vi.resetModules();
    vi.doMock('@balance/schema', async (importOriginal) => ({
      ...(await importOriginal<typeof import('@balance/schema')>()),
      MAX_RECEIPT_ASSIGNEE_ENTRIES: 1,
    }));
    const { App: LimitedApp } = await import('../src/app/App');
    const { routes: limitedRoutes } = await import('../src/app/routes');
    const g = await seedReceipt();
    const router = createMemoryRouter(limitedRoutes, {
      initialEntries: [`/group/expenses/${g.expenseId}/assign`],
    });
    render(<LimitedApp router={router} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /^Pizza, / }));
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(screen.getByRole('button', { name: /^Beer, / }));
    expect(await screen.findByRole('alert')).toHaveTextContent(s.tooLarge);
    expect(screen.queryByText(s.tapFailed)).toBeNull();
    expect(s.tooLarge).not.toMatch(/—/);
  });
});

describe('assign screen and right to left names', () => {
  const hebrew = '\u05e4\u05d9\u05e6\u05d4';
  const isolated = `\u2068${hebrew}\u2069`;

  it('puts direction isolates around an item name in the labels of its row', async () => {
    const g = await seedReceipt({
      scan: {
        currency: 'GBP',
        items: [
          { name: hebrew, line_minor: 1200 },
          { name: 'Beer', line_minor: 900 },
        ],
      },
    });
    const router = createMemoryRouter(routes, {
      initialEntries: [`/group/expenses/${g.expenseId}/assign`],
    });
    render(<App router={router} />);
    expect(
      await screen.findByRole('button', { name: s.lineLabel(isolated, '£12.00', s.whoNone) }),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: s.sharesButton(isolated) })).toBeVisible();
    // A plain name stays as it was.
    expect(screen.getByRole('button', { name: s.sharesButton('Beer') })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: s.sharesButton(isolated) }));
    expect(screen.getByRole('group', { name: s.sharesGroup(isolated) })).toBeVisible();
    expect(screen.getAllByRole('button', { name: s.more('Ana', isolated) })).not.toHaveLength(0);
  });

  it('isolates only text with right to left letters or direction controls', () => {
    expect(isolateRtl('Pizza')).toBe('Pizza');
    expect(isolateRtl(hebrew)).toBe(isolated);
    expect(isolateRtl('x\u202ey')).toBe('\u2068x\u202ey\u2069');
  });
});
