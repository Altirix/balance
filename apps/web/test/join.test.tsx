import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ClientEvent, MAX_MEMBER_NAME_LENGTH } from '@balance/schema';
import { createMemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { PENDING_TOKEN_KEY, consumeLinkToken } from '../src/app/link-token';
import { routes } from '../src/app/routes';
import { getDb } from '../src/db/schema';
import { formatShortDate } from '../src/group/format';
import { loadOutbox, loadState } from '../src/group/local';
import { en } from '../src/i18n/en';
import { TOKEN, json, resetAll, sampleLog, seedGroup } from './helpers';

const s = en.screens.whoAreYou;
const log = sampleLog();

function renderAt(path: string, state?: unknown) {
  const router = createMemoryRouter(routes, {
    initialEntries: [state === undefined ? path : { pathname: path, state }],
  });
  const view = render(<App router={router} />);
  return { router, ...view };
}

/** Mock group and pull routes like the server. `deny` answers 401 to everything. */
function mockServer(options: { deny?: boolean; fail?: () => boolean } = {}) {
  const fn = vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (options.fail?.()) return Promise.reject(new TypeError('Failed to fetch'));
    if (options.deny) return Promise.resolve(json({ error: { code: 'unauthorized' } }, 401));
    if (url.includes('/events')) {
      return Promise.resolve(
        json({ events: log.stored, next: log.stored.length, has_more: false, head_seq: 4 }),
      );
    }
    return Promise.resolve(
      json({
        id: log.groupId,
        name: 'Flat 12',
        base_currency: 'GBP',
        time_zone: 'Europe/London',
        head_seq: 4,
      }),
    );
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

/** Open a link the way the browser does: fragment in the URL, consumed once at start. */
async function openLink(fragment = `t=${TOKEN}&g=${log.groupId}`) {
  window.history.replaceState(null, '', `/g#${fragment}`);
  await consumeLinkToken();
}

beforeEach(resetAll);
afterEach(() => {
  vi.unstubAllGlobals();
  return resetAll();
});

describe('join by link', () => {
  it('pulls the log and lists active members with their join dates', async () => {
    const fetchMock = mockServer();
    await openLink();
    expect(window.location.href).not.toContain(TOKEN);
    renderAt('/g');

    expect(await screen.findByRole('heading', { level: 1, name: s.title })).toBeVisible();
    expect(screen.getByText(s.opened('Flat 12'))).toBeVisible();
    const list = await screen.findByRole('list', { name: s.listLabel });
    const since = formatShortDate('2025-09-01', new Date().toISOString().slice(0, 10));
    const buttons = within(list).getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      s.memberLabel('Ana', since),
      s.memberLabel('Ben', since),
      s.memberLabel('Chloe', since),
    ]);
    expect(within(list).getAllByText(s.memberSince(since))).toHaveLength(3);
    expect(screen.getByText(s.noAccount)).toBeVisible();
    expect(screen.getByText(s.onlyDevice)).toBeVisible();

    // Token went out only as a Bearer header, never in a URL.
    for (const [url, init] of fetchMock.mock.calls as unknown as [string, RequestInit][]) {
      expect(url).not.toContain(TOKEN);
      expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
    }
    // Stored: group row, events, and the pending link is gone.
    const row = await getDb().groups.get(log.groupId);
    expect(row).toMatchObject({ token: TOKEN, name: 'Flat 12', selected_member_id: null });
    expect(await getDb().events.count()).toBe(4);
    expect(await getDb().meta.get(PENDING_TOKEN_KEY)).toBeUndefined();
  });

  it('stores the selection on tap, and a second visit skips the screen', async () => {
    mockServer();
    await openLink();
    const user = userEvent.setup();
    const first = renderAt('/g');
    await user.click(await screen.findByRole('button', { name: /^Ben/ }));

    expect(
      await screen.findByRole('heading', { level: 1, name: en.screens.groupHome.title }),
    ).toBeVisible();
    const benId = log.events[2]!.entity_id;
    expect((await getDb().groups.get(log.groupId))?.selected_member_id).toBe(benId);
    first.unmount();

    // Second visit: "/who" and "/g" without a token both go straight to the group.
    const second = renderAt('/who');
    await screen.findByRole('heading', { level: 1, name: en.screens.groupHome.title });
    expect(screen.queryByRole('heading', { name: s.title })).not.toBeInTheDocument();
    second.unmount();
    renderAt('/g');
    await screen.findByRole('heading', { level: 1, name: en.screens.groupHome.title });
  });

  it('a new link for a known group keeps the stored choice and skips the screen', async () => {
    await seedGroup({ log });
    mockServer();
    await openLink();
    renderAt('/g');
    await screen.findByRole('heading', { level: 1, name: en.screens.groupHome.title });
    expect((await getDb().groups.get(log.groupId))?.selected_member_id).toBe(log.creatorId);
  });

  it('"I am not listed. Add me" queues a valid member.added and selects it', async () => {
    const fetchMock = mockServer();
    await openLink();
    const user = userEvent.setup();
    renderAt('/g');
    await user.click(await screen.findByRole('button', { name: s.notListed }));
    await user.type(screen.getByLabelText(s.nameLabel), '  Dan ');
    await user.click(screen.getByRole('button', { name: s.add }));

    expect(
      await screen.findByRole('heading', { level: 1, name: en.screens.groupHome.title }),
    ).toBeVisible();

    const outbox = await loadOutbox(log.groupId);
    expect(outbox).toHaveLength(1);
    const row = outbox[0]!;
    expect(row).toMatchObject({ state: 'pending', error: null, local_order: 1 });
    const event = ClientEvent.parse(row.event);
    expect(event.type).toBe('member.added');
    if (event.type !== 'member.added') throw new Error('type');
    expect(event.payload.name).toBe('Dan');
    expect(event.payload.periods).toEqual([
      { join_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), leave_date: null },
    ]);
    expect(event.author_member_id).toBe(event.entity_id);
    expect(event.group_id).toBe(log.groupId);
    expect(row.id).toBe(event.id);

    expect((await getDb().groups.get(log.groupId))?.selected_member_id).toBe(event.entity_id);
    // Nothing is pushed here: only the join requests went out. The sync pill shows the wait.
    expect(
      (fetchMock.mock.calls as unknown as [string, RequestInit][]).every(
        ([, init]) => init.method === 'GET',
      ),
    ).toBe(true);
    expect(
      within(screen.getByRole('status', { name: en.sync.label })).getByText('1 waiting'),
    ).toBeVisible();
    // The projection shows the new member on top of the confirmed log.
    const state = await loadState(log.groupId);
    expect(Object.keys(state.members)).toHaveLength(4);
  });

  it('rejects an empty name when adding yourself', async () => {
    mockServer();
    await openLink();
    const user = userEvent.setup();
    renderAt('/g');
    await user.click(await screen.findByRole('button', { name: s.notListed }));
    await user.click(screen.getByRole('button', { name: s.add }));
    expect(await screen.findByRole('alert')).toHaveTextContent(s.errorName(MAX_MEMBER_NAME_LENGTH));
    expect(await getDb().outbox.count()).toBe(0);
  });
});

describe('join errors', () => {
  it('shows a clear message with no technical detail for a wrong or revoked link', async () => {
    mockServer({ deny: true });
    await openLink();
    renderAt('/g');
    expect(
      await screen.findByRole('heading', { name: en.screens.join.invalidTitle }),
    ).toBeVisible();
    expect(screen.getByText(en.screens.join.invalidBody)).toBeVisible();
    expect(document.body.textContent).not.toMatch(/401|unauthorized|Bearer|HTTP/i);
    expect(document.body.textContent).not.toContain(TOKEN);
    expect(await getDb().groups.count()).toBe(0);
    expect(await getDb().meta.get(PENDING_TOKEN_KEY)).toBeUndefined();
  });

  it('shows the same error for a link without a group ID', async () => {
    const fetchMock = mockServer();
    await openLink(`t=${TOKEN}`);
    renderAt('/g');
    expect(
      await screen.findByRole('heading', { name: en.screens.join.invalidTitle }),
    ).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the error when /g opens with no link and no stored group', async () => {
    mockServer();
    renderAt('/g');
    expect(
      await screen.findByRole('heading', { name: en.screens.join.invalidTitle }),
    ).toBeVisible();
  });

  it('offers a retry when there is no signal, and the retry works', async () => {
    let down = true;
    mockServer({ fail: () => down });
    await openLink();
    const user = userEvent.setup();
    renderAt('/g');
    expect(
      await screen.findByRole('heading', { name: en.screens.join.unreachableTitle }),
    ).toBeVisible();
    down = false;
    await user.click(screen.getByRole('button', { name: en.screens.join.retry }));
    expect(await screen.findByRole('heading', { level: 1, name: s.title })).toBeVisible();
  });

  it('rejects a log with a gap', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) =>
        Promise.resolve(
          String(input).includes('/events')
            ? json({ events: log.stored.slice(1), next: 4, has_more: false, head_seq: 4 })
            : json({
                id: log.groupId,
                name: 'Flat 12',
                base_currency: 'GBP',
                time_zone: 'Europe/London',
                head_seq: 4,
              }),
        ),
      ),
    );
    await openLink();
    renderAt('/g');
    expect(
      await screen.findByRole('heading', { name: en.screens.join.invalidTitle }),
    ).toBeVisible();
    expect(await getDb().groups.count()).toBe(0);
  });
});

describe('route guards', () => {
  it('sends a group screen to Landing when no group is known', async () => {
    renderAt('/expenses');
    expect(
      await screen.findByRole('heading', { level: 1, name: en.screens.landing.title }),
    ).toBeVisible();
  });

  it('sends a group screen to "Who are you" when no member is selected', async () => {
    await seedGroup({ selected: false });
    const { router } = renderAt('/group');
    expect(await screen.findByRole('heading', { level: 1, name: s.title })).toBeVisible();
    expect(router.state.location.pathname).toBe('/who');
  });

  it('sends "Who are you" to Landing when no group is known', async () => {
    renderAt('/who');
    expect(
      await screen.findByRole('heading', { level: 1, name: en.screens.landing.title }),
    ).toBeVisible();
  });

  it('lets a device with a chosen member open group screens', async () => {
    await seedGroup({ log });
    renderAt('/expenses');
    expect(
      await screen.findByRole('heading', { level: 1, name: en.screens.expenses.title }),
    ).toBeVisible();
  });
});

describe('settings: this device', () => {
  it('shows who you are and lets you change it', async () => {
    await seedGroup({ log });
    const user = userEvent.setup();
    renderAt('/more/settings');
    const t = en.screens.settings;
    expect(await screen.findByText(t.youAre('Ana', 'Flat 12'))).toBeVisible();

    await user.click(screen.getByRole('link', { name: t.change }));
    expect(await screen.findByRole('heading', { level: 1, name: s.title })).toBeVisible();
    await user.click(await screen.findByRole('button', { name: /^Chloe/ }));

    expect(await screen.findByText(t.youAre('Chloe', 'Flat 12'))).toBeVisible();
    await waitFor(async () =>
      expect((await getDb().groups.get(log.groupId))?.selected_member_id).toBe(
        log.events[3]!.entity_id,
      ),
    );
  });
});

describe('landing', () => {
  it('shows the headline, value statement, privacy points and link note', () => {
    renderAt('/');
    const t = en.screens.landing;
    // The app bar names the app; the page heading says what it does, and is the only h1.
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: t.title })).toBeVisible();
    expect(screen.queryByRole('heading', { name: en.app.name })).toBeNull();
    expect(screen.getByRole('link', { name: en.app.name })).toHaveAttribute('href', '/');
    expect(screen.getByText(t.valueStatement)).toBeVisible();
    const main = screen.getByRole('main');
    const points = within(main).getAllByRole('listitem');
    expect(points.map((p) => p.textContent)).toEqual([...t.points]);
    expect(screen.getByText(t.openLinkHint)).toBeVisible();
    expect(screen.getByRole('link', { name: t.create })).toHaveAttribute('href', '/new');
  });
});
