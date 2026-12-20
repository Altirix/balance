import { cleanup, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GROUP_CREATION_CLOSED_CODE } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPublic } from '../src/api/client';
import { getDb } from '../src/db/store';
import { useGroupCreationClosed } from '../src/features/instance';
import { en } from '../src/i18n/en';
import { json, resetAll } from './helpers';
import { renderAt } from './render-at';

const landing = en.screens.landing;
const create = en.screens.createGroup;

/** Stubs fetch: `/v1/instance` answers `instance`, a create answers `create`. */
function stub(instance: () => Response, createAnswer: () => Response = () => json({}, 500)) {
  const fn = vi.fn((url: RequestInfo | URL) =>
    Promise.resolve(String(url).endsWith('/v1/instance') ? instance() : createAnswer()),
  );
  vi.stubGlobal('fetch', fn);
  return fn;
}

const closedAnswer = () =>
  json(
    {
      error: {
        code: GROUP_CREATION_CLOSED_CODE,
        message: 'New groups are created by the person who runs this server.',
      },
    },
    403,
  );

beforeEach(resetAll);
afterEach(() => {
  vi.unstubAllGlobals();
  return resetAll();
});

async function fillAndSubmit() {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText(en.common.groupName), 'Flat 12');
  await user.type(screen.getByLabelText(en.common.yourName), 'Ana');
  await user.click(screen.getByRole('button', { name: en.common.createGroup }));
}

describe('group creation closed', () => {
  it('reads GET /v1/instance and checks its shape', async () => {
    stub(() => json({ group_creation: 'operator' }));
    await expect(getPublic('instance')).resolves.toEqual({ group_creation: 'operator' });
    stub(() => json({ group_creation: 'everyone' }));
    await expect(getPublic('instance')).rejects.toMatchObject({ code: 'invalid_response' });
    stub(() => json({ error: { code: 'not_found' } }, 404));
    await expect(getPublic('instance')).rejects.toMatchObject({ status: 404 });
  });

  it('landing keeps "Create group" on an open server', async () => {
    stub(() => json({ group_creation: 'open' }));
    renderAt('/');
    expect(await screen.findByRole('link', { name: en.common.createGroup })).toBeVisible();
    expect(screen.queryByText(landing.creationClosed)).toBeNull();
  });

  it('landing hides "Create group" and restore, and says why, on a closed server', async () => {
    stub(() => json({ group_creation: 'operator' }));
    renderAt('/');
    expect(await screen.findByText(landing.creationClosed)).toBeVisible();
    expect(screen.getByText(landing.closedTitle)).toBeVisible();
    expect(screen.queryByRole('link', { name: en.common.createGroup })).toBeNull();
    expect(screen.queryByRole('link', { name: en.common.restoreABackup })).toBeNull();
  });

  it('creation reads as unknown, not open, until the server answers', async () => {
    let answer: (reply: Response) => void = () => {};
    vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => (answer = resolve)));
    const { result } = renderHook(useGroupCreationClosed);
    expect(result.current).toBeUndefined();
    answer(json({ group_creation: 'operator' }));
    await waitFor(() => expect(result.current).toBe(true));
  });

  it('landing keeps "Create group" when the server cannot be asked or is older', async () => {
    stub(() => json({ error: { code: 'not_found' } }, 404));
    renderAt('/');
    expect(await screen.findByRole('link', { name: en.common.createGroup })).toBeVisible();
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')));
    cleanup();
    renderAt('/');
    expect(await screen.findByRole('link', { name: en.common.createGroup })).toBeVisible();
  });

  it('a stale open answer: the 403 on submit shows the notice and stores nothing', async () => {
    stub(() => json({ group_creation: 'open' }), closedAnswer);
    renderAt('/new');
    await fillAndSubmit();
    expect(await screen.findByText(create.creationClosed)).toBeVisible();
    expect(screen.queryByText(create.errorFailed)).toBeNull();
    expect(screen.queryByRole('button', { name: en.common.createGroup })).toBeNull();
    expect(await getDb().groups.count()).toBe(0);
  });

  it('the create screen shows the notice, not the form, once the mode is known', async () => {
    stub(() => json({ group_creation: 'operator' }));
    const router = renderAt('/');
    await screen.findByText(landing.creationClosed);
    await router.navigate('/new');
    // The landing notice has the same words, so wait for what only the create screen shows.
    await screen.findByRole('link', { name: create.creationClosedBack });
    expect(screen.getByText(create.creationClosed)).toBeVisible();
    expect(screen.queryByLabelText(en.common.groupName)).toBeNull();
  });

  it('the restore screen shows the notice when the server is known to be closed', async () => {
    stub(() => json({ group_creation: 'operator' }));
    const router = renderAt('/');
    await screen.findByText(landing.creationClosed);
    await router.navigate('/import');
    expect(await screen.findByText(en.exportData.import.creationClosed)).toBeVisible();
  });
});
