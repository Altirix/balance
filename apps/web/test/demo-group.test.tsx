import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getGroup } from '../src/api/client';
import { getPublic } from '../src/api/client';
import { App } from '../src/app/App';
import { peekPendingLink } from '../src/app/link-token';
import { routes } from '../src/app/routes';
import { getDb } from '../src/db/store';
import { formatDemoReset } from '../src/features/demo';
import { DELETED_NOTICE_KEY, DEMO_RESET_NOTICE, forgetDeletedGroup } from '../src/group/deleted';
import { addMeToGroup } from '../src/group/local';
import { en } from '../src/i18n/en';
import { TOKEN, json, resetAll, seedGroup, expectHeading } from './helpers';

const d = en.demo;
const landing = en.screens.landing;
const DEMO = { resets_at: '2026-12-07T18:00:00.000Z', reset_hours: 6 };
const DEMO_GROUP = '0193b2f0-7c1e-7d3a-9b4e-2f6a8c1d5e70';
/** A token in the canonical form of the server (22 base64url characters). */
const DEMO_TOKEN = 'Dm0x'.padEnd(22, 'A');

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

/** Stubs fetch: `/v1/instance` answers `instance`, `/v1/demo` answers `demo`, others 404. */
function stub(instance: unknown, demo: () => Response = () => json({}, 404)) {
  const fn = vi.fn((url: RequestInfo | URL) => {
    const path = String(url);
    if (path.endsWith('/v1/instance')) return Promise.resolve(json(instance));
    if (path.endsWith('/v1/demo')) return Promise.resolve(demo());
    return Promise.resolve(json({ error: { code: 'not_found' } }, 404));
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

beforeEach(resetAll);
afterEach(() => {
  vi.unstubAllGlobals();
  return resetAll();
});

describe('demo group on the start page (D36)', () => {
  it('reads GET /v1/demo and checks its shape', async () => {
    stub({}, () => json({ group_id: DEMO_GROUP, token: DEMO_TOKEN, ...DEMO }));
    await expect(getPublic('demo')).resolves.toEqual({
      group_id: DEMO_GROUP,
      token: DEMO_TOKEN,
      ...DEMO,
    });
    stub({}, () => json({ group_id: DEMO_GROUP }));
    await expect(getPublic('demo')).rejects.toMatchObject({ code: 'invalid_response' });
    stub({});
    await expect(getPublic('demo')).rejects.toMatchObject({ status: 404 });
  });

  it('shows no demo entry when the server does not offer it', async () => {
    const fetchMock = stub({ group_creation: 'open' });
    renderAt('/');
    expect(await screen.findByRole('link', { name: en.common.createGroup })).toBeVisible();
    expect(screen.queryByRole('button', { name: d.landing.open })).toBeNull();
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/v1/demo'))).toBe(false);
  });

  it('opens the demo through the join flow, also on a closed server', async () => {
    stub({ group_creation: 'operator', demo: true }, () =>
      json({ group_id: DEMO_GROUP, token: DEMO_TOKEN, ...DEMO }),
    );
    const router = renderAt('/');
    expect(await screen.findByText(landing.creationClosed)).toBeVisible();
    const button = await screen.findByRole('button', { name: d.landing.open });
    expect(screen.getByText(d.landing.hint)).toBeVisible();
    await userEvent.setup().click(button);
    await waitFor(() => expect(router.state.location.pathname).toBe('/g'));
    // The join screen took the link, or it still waits in the pending slot.
    const pending = await peekPendingLink();
    expect([undefined, { token: DEMO_TOKEN, groupId: DEMO_GROUP }]).toContainEqual(pending);
  });

  it('says so when the demo cannot be opened', async () => {
    stub({ group_creation: 'open', demo: true });
    renderAt('/');
    await userEvent.setup().click(await screen.findByRole('button', { name: d.landing.open }));
    expect(await screen.findByRole('alert')).toHaveTextContent(d.landing.failed);
    expect(await peekPendingLink()).toBeUndefined();
  });
});

describe('inside the demo group (D36)', () => {
  it('reads the demo facts with the group metadata', async () => {
    const base = { id: DEMO_GROUP, name: 'Demo', base_currency: 'EUR', time_zone: 'UTC' };
    stub({});
    vi.stubGlobal('fetch', () => Promise.resolve(json({ ...base, head_seq: 3, demo: DEMO })));
    expect((await getGroup(DEMO_GROUP, { token: TOKEN, grant: null })).demo).toEqual(DEMO);
    vi.stubGlobal('fetch', () => Promise.resolve(json({ ...base, head_seq: 3, demo: null })));
    expect((await getGroup(DEMO_GROUP, { token: TOKEN, grant: null })).demo).toBeNull();
    vi.stubGlobal('fetch', () => Promise.resolve(json({ ...base, head_seq: 3 })));
    expect((await getGroup(DEMO_GROUP, { token: TOKEN, grant: null })).demo).toBeNull();
  });

  it('shows the permanent notice with the reset interval and the next reset', async () => {
    stub({});
    await seedGroup({ demo: DEMO });
    renderAt('/group');
    const notice = await screen.findByTestId('demo-notice');
    expect(notice).toHaveTextContent(d.notice.body(6, formatDemoReset(DEMO.resets_at)));
    expect(notice).toHaveAccessibleName(d.notice.label);
  });

  it('shows no notice in a normal group', async () => {
    stub({});
    await seedGroup();
    renderAt('/group');
    expect(await screen.findByRole('navigation', { name: en.common.group })).toBeVisible();
    expect(screen.queryByTestId('demo-notice')).toBeNull();
  });

  it('More offers no PIN, new link or delete, and says why', async () => {
    stub({});
    await seedGroup({ demo: DEMO });
    renderAt('/more');
    // The PIN and link rows both say why, and none of the three rows opens anything.
    expect(await screen.findAllByText(d.refused.security)).toHaveLength(2);
    expect(screen.getByText(d.refused.delete)).toBeVisible();
    for (const name of [en.common.groupPin, en.common.groupLink, en.common.deleteGroup]) {
      expect(screen.queryByRole('button', { name: new RegExp(`^${name}`) })).toBeNull();
    }
  });

  it('Your data offers no import, and says why', async () => {
    stub({});
    await seedGroup({ demo: DEMO });
    renderAt('/more/export');
    expect(await screen.findByText(d.refused.import)).toBeVisible();
    expect(
      screen.queryByRole('link', { name: new RegExp(`^${en.exportData.screen.importRow}`) }),
    ).toBeNull();
  });

  it('the photo row has no add tile, and says why in its place', async () => {
    stub({});
    await seedGroup({ demo: DEMO });
    renderAt('/group/add');
    expect(await screen.findByText(d.refused.photos)).toBeVisible();
    expect(screen.queryByRole('button', { name: en.attachments.section.add })).toBeNull();
  });

  it('the import screen says why it does not run', async () => {
    stub({});
    await seedGroup({ demo: DEMO });
    renderAt('/more/import');
    expect(await screen.findByText(d.refused.import)).toBeVisible();
  });

  it('a reset wipes the demo group at once, unsent changes too, and says it was reset', async () => {
    stub({});
    const log = await seedGroup({ demo: DEMO });
    await addMeToGroup(log.groupId, 'Dot');
    const db = getDb();
    expect(await db.outbox.count()).toBe(1);
    await forgetDeletedGroup(log.groupId);
    expect(await db.groups.get(log.groupId)).toBeUndefined();
    expect((await db.meta.get(DELETED_NOTICE_KEY))?.value).toBe(DEMO_RESET_NOTICE);
    // A second 410 (stream and pull both hear it) keeps the demo notice.
    await forgetDeletedGroup(log.groupId);
    expect((await db.meta.get(DELETED_NOTICE_KEY))?.value).toBe(DEMO_RESET_NOTICE);
    renderAt('/deleted');
    await expectHeading({ name: d.reset.title });
    expect(screen.getByText(d.reset.body)).toBeVisible();
  });
});
