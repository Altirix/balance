import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clockOf } from '../src/group/format';
import { en } from '../src/i18n/en';
import { activityRows } from './activity-support';
import { resetAll } from './helpers';
import { renderAt } from './render-at';
import { world } from './world';

/*
 * Every Activity row writes its time with clockOf, once per render. Counting its calls counts row
 * renders: loading a page more must draw only the new rows, not the 50 already shown.
 */
vi.mock('../src/group/format', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/group/format')>();
  return { ...real, clockOf: vi.fn(real.clockOf) };
});

const a = en.activity;
const rowRenders = vi.mocked(clockOf);

beforeEach(async () => {
  const log = world({ on: '2025-11-20' });
  for (let i = 0; i < 60; i += 1) {
    log.expense({
      title: `Bill ${i}`,
      amount: 1000,
      paidBy: 'Ana',
      split: ['Ana', 'Ben'],
      ts: new Date(Date.UTC(2025, 10, 25, 10, 0, i)).toISOString(),
    });
  }
  await log.save();
});

afterEach(async () => {
  await resetAll();
});

async function showFeed() {
  renderAt('/activity');
  const list = await screen.findByRole('list', { name: a.listLabel });
  expect(activityRows(list)).toHaveLength(50);
  // The device ID (it labels this device's own rows) and the live feed arrive after the first
  // draw: wait until the rows stop drawing before counting.
  await waitFor(async () => {
    rowRenders.mockClear();
    await act(() => new Promise((done) => setTimeout(done, 100)));
    expect(rowRenders).not.toHaveBeenCalled();
  });
  return list;
}

describe('activity feed renders', () => {
  it('draws only the new rows when more load', async () => {
    await showFeed();
    rowRenders.mockClear();

    await userEvent.click(screen.getByRole('button', { name: a.showMore(50, 61) }));

    const list = await screen.findByRole('list', { name: a.listLabel });
    expect(activityRows(list)).toHaveLength(61);
    expect(rowRenders).toHaveBeenCalledTimes(11);
  }, 30_000);

  it('draws only the row that unfolds when one is opened', async () => {
    await showFeed();
    rowRenders.mockClear();

    await userEvent.click(
      screen.getByRole('button', { name: 'You added Bill 59', expanded: false }),
    );

    expect(screen.getByRole('button', { name: 'You added Bill 59', expanded: true })).toBeVisible();
    expect(rowRenders).toHaveBeenCalledTimes(1);
  }, 30_000);
});
