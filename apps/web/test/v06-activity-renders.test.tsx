import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryRouter } from '../src/app/router';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { getDeviceId } from '../src/db/identity';
import { clockOf } from '../src/features/activity';
import { en } from '../src/i18n/en';
import { activityRows } from './activity-support';
import { LogBuilder } from './activity-seed';
import { resetAll } from './helpers';

/*
 * Every Activity row writes its time with clockOf, once per render. Counting its calls counts row
 * renders: loading a page more must draw only the new rows, not the 50 already shown.
 */
vi.mock('../src/features/activity', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/features/activity')>();
  return { ...real, clockOf: vi.fn(real.clockOf) };
});

const a = en.activity;
const rowRenders = vi.mocked(clockOf);

beforeEach(async () => {
  const log = new LogBuilder();
  log.createGroup();
  for (let i = 0; i < 60; i += 1) {
    log.expense(`Bill ${i}`, 1000, 'Ana', ['Ana', 'Ben'], {
      ts: new Date(Date.UTC(2025, 10, 25, 10, 0, i)).toISOString(),
    });
  }
  await log.save();
});

afterEach(async () => {
  await resetAll();
});

async function showFeed() {
  render(<App router={createMemoryRouter(routes, { initialEntries: ['/activity'] })} />);
  const list = await screen.findByRole('list', { name: a.listLabel });
  expect(activityRows(list)).toHaveLength(50);
  // The device ID labels this device's own rows: let it arrive before counting.
  await act(async () => {
    await getDeviceId();
  });
  return list;
}

describe('activity feed renders', () => {
  it('draws only the new rows when more load', async () => {
    await showFeed();
    rowRenders.mockClear();

    await userEvent.click(screen.getByRole('button', { name: a.loadMoreLabel(50, 61) }));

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
