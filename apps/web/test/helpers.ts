import type { DemoInfo, StoredEvent } from '@balance/schema';
import { cleanup, screen, waitFor, within, type ByRoleOptions } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { expect } from 'vitest';
import { setActiveGroupId } from '../src/db/identity';
import { getDb } from '../src/db/store';
import { en } from '../src/i18n/en';
import { buildCreateGroupEvents } from '../src/group/events';
import { saveGroup, toStoredEvent } from '../src/group/local';
import { resetGroupCreation } from '../src/features/instance';
import { resetSyncStatus } from '../src/state/sync-status';
import { resetTrail } from '../src/app/up';
import { resetLinks } from '../src/features/account/links';
import { pendingClaim, pendingApprove, pendingPair } from '../src/features/account/pending';
import { setAccountSession } from '../src/api/client';
import { signedIn } from '../src/features/account/session';

/** The title of group home (Balances) once loaded, "Hi, <name>"; while loading it is "Balances". */
export const GROUP_HOME_TITLE = new RegExp(`^${en.balances.greeting}`);

export const TOKEN = 'k3Jx9Qw2_Lm-Zt8Rb4VnYp7A';

/**
 * Empty every store and reset shared state between tests. The screens go first: a test file's
 * afterEach runs before setup's cleanup, and a screen still open could set state again after
 * the reset (a late sign-in check made a later test start signed in).
 */
export async function resetAll(): Promise<void> {
  cleanup();
  const db = getDb();
  await Promise.all(db.tables.map((table) => table.clear()));
  resetSyncStatus();
  resetGroupCreation();
  resetTrail();
  resetLinks();
  pendingClaim.set(null);
  pendingPair.set(null);
  pendingApprove.set(null);
  setAccountSession(null);
  signedIn.set(false);
  window.history.replaceState(null, '', '/');
}

/**
 * Waits until a heading is on screen. A screen shows its loading state under the same title
 * first, so a heading found by `findByRole` can be replaced before the next line checks it.
 */
export async function expectHeading(options: ByRoleOptions): Promise<void> {
  await waitFor(() => expect(screen.getByRole('heading', options)).toBeVisible());
}

/** A group log as the server would return it: Ana (creator), Ben, Chloe. */
export function sampleLog(timeZone = 'Europe/London') {
  const built = buildCreateGroupEvents({
    name: 'Flat 12',
    baseCurrency: 'GBP',
    timeZone,
    creatorName: 'Ana',
    otherNames: ['Ben', 'Chloe'],
    deviceId: 'device-of-ana',
    now: new Date('2025-09-01T10:00:00Z'),
  });
  const events: StoredEvent[] = built.events.map((e, i) => toStoredEvent(e, i + 1));
  return { ...built, stored: events };
}

/** Put a group with a chosen member on this device. */
export async function seedGroup(
  options: { selected?: boolean; log?: ReturnType<typeof sampleLog>; demo?: DemoInfo } = {},
) {
  const log = options.log ?? sampleLog();
  await saveGroup({
    groupId: log.groupId,
    token: TOKEN,
    name: 'Flat 12',
    baseCurrency: 'GBP',
    events: log.stored,
    cursorSeq: log.stored.length,
    selectedMemberId: options.selected === false ? null : log.creatorId,
    ...(options.demo === undefined ? {} : { demo: options.demo }),
  });
  await setActiveGroupId(log.groupId);
  return log;
}

/** Build a JSON response for a mocked fetch. */
export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * Picks an option of the app's dropdown (components/Dropdown): taps the trigger, then the option
 * by its words, as a person does.
 */
export async function chooseOption(
  trigger: HTMLElement,
  option: string | RegExp,
  user: Pick<UserEvent, 'click'> = userEvent,
): Promise<void> {
  await user.click(trigger);
  const list = await screen.findByRole('listbox');
  await user.click(within(list).getByRole('option', { name: option }));
}

/**
 * A new expense starts with nobody in the split: taps the "Everyone" chip, as a person does to
 * share it with all who can join.
 */
export async function addEveryoneToSplit(
  user: Pick<UserEvent, 'click'> = userEvent,
): Promise<void> {
  await user.click(await screen.findByRole('button', { name: en.sheets.split.everyoneLabel }));
}
