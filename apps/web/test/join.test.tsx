import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ClientEvent } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PENDING_TOKEN_KEY, consumeLinkToken } from '../src/app/link-token';
import { getDb } from '../src/db/store';
import { formatAmount } from '../src/components/money';
import { formatShortDate } from '../src/group/format';
import { loadOutbox, loadState } from '../src/group/local';
import { en } from '../src/i18n/en';
import { TOKEN, json, resetAll, GROUP_HOME_TITLE, expectHeading } from './helpers';
import { renderAt } from './render-at';
import { world } from './world';

const s = en.screens.whoAreYou;
const log = world();

/** Mock group and pull routes like the server. `deny` answers 401 to everything. */
function mockServer(options: { deny?: boolean; fail?: () => boolean } = {}) {
  const fn = vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (options.fail?.()) return Promise.reject(new TypeError('Failed to fetch'));
    if (options.deny) return Promise.resolve(json({ error: { code: 'unauthorized' } }, 401));
    if (url.includes('/events')) {
      return Promise.resolve(
        json({ events: log.events, next: log.events.length, has_more: false, head_seq: 4 }),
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
  vi.useRealTimers();
  vi.unstubAllGlobals();
  return resetAll();
});

describe('join by link', () => {
  it('pulls the log and lists active members with their join dates', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-15T12:00:00Z'));
    const fetchMock = mockServer();
    await openLink();
    expect(window.location.href).not.toContain(TOKEN);
    renderAt('/g');

    await expectHeading({ level: 1, name: en.common.whoAreYou });
    expect(screen.getByText(s.opened('Flat 12'))).toBeVisible();
    const list = await screen.findByRole('list', { name: en.common.members });
    const since = formatShortDate('2025-09-01', '2026-12-15');
    const buttons = within(list).getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      s.memberLabel('Ana', since),
      s.memberLabel('Ben', since),
      s.memberLabel('Chloe', since),
    ]);
    expect(within(list).getAllByText(s.memberSince(since))).toHaveLength(3);
    expect(screen.getByText(s.foot)).toBeVisible();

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

    await expectHeading({ level: 1, name: GROUP_HOME_TITLE });
    const benId = log.ids.Ben;
    expect((await getDb().groups.get(log.groupId))?.selected_member_id).toBe(benId);
    first.unmount();

    // Second visit: "/who" and "/g" without a token both go straight to the group.
    const second = renderAt('/who');
    await screen.findByRole('heading', { level: 1, name: GROUP_HOME_TITLE });
    expect(screen.queryByRole('heading', { name: en.common.whoAreYou })).not.toBeInTheDocument();
    second.unmount();
    renderAt('/g');
    await screen.findByRole('heading', { level: 1, name: GROUP_HOME_TITLE });
  });

  it('a new link for a known group keeps the stored choice and skips the screen', async () => {
    await log.save();
    mockServer();
    await openLink();
    renderAt('/g');
    await screen.findByRole('heading', { level: 1, name: GROUP_HOME_TITLE });
    expect((await getDb().groups.get(log.groupId))?.selected_member_id).toBe(log.creatorId);
  });

  it('"I am not listed. Add me" queues a valid member.added and selects it', async () => {
    const fetchMock = mockServer();
    await openLink();
    const user = userEvent.setup();
    renderAt('/g');
    await user.click(await screen.findByRole('button', { name: s.notListedLabel }));
    // The card opens in place with the name field focused.
    expect(screen.getByLabelText(en.common.yourName)).toHaveFocus();
    await user.type(screen.getByLabelText(en.common.yourName), '  Dan ');
    await user.click(screen.getByRole('button', { name: s.add }));

    await expectHeading({ level: 1, name: GROUP_HOME_TITLE });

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

  it('keeps Add me off for an empty name, without an error', async () => {
    mockServer();
    await openLink();
    const user = userEvent.setup();
    renderAt('/g');
    await user.click(await screen.findByRole('button', { name: s.notListedLabel }));
    expect(screen.getByRole('button', { name: s.add })).toBeDisabled();
    await user.type(screen.getByLabelText(en.common.yourName), '   ');
    expect(screen.getByRole('button', { name: s.add })).toBeDisabled();
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(screen.getByRole('button', { name: en.common.cancel }));
    expect(screen.getByRole('button', { name: s.notListedLabel })).toBeVisible();
    expect(await getDb().outbox.count()).toBe(0);
  });

  it('says a name is taken, ignoring case and accents, and keeps Add me off', async () => {
    mockServer();
    await openLink();
    const user = userEvent.setup();
    renderAt('/g');
    await user.click(await screen.findByRole('button', { name: s.notListedLabel }));
    await user.type(screen.getByLabelText(en.common.yourName), 'ána');
    expect(screen.getByRole('alert')).toHaveTextContent(s.nameTaken('Ana', 'an Ana'));
    expect(screen.getByRole('button', { name: s.add })).toBeDisabled();
    await user.type(screen.getByLabelText(en.common.yourName), ' S');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: s.add })).toBeEnabled();
  });
});

describe('join errors', () => {
  it('shows a clear message with no technical detail for a wrong or revoked link', async () => {
    mockServer({ deny: true });
    await openLink();
    renderAt('/g');
    await expectHeading({ name: en.screens.join.invalidTitle });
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
    await expectHeading({ name: en.screens.join.invalidTitle });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the error when /g opens with no link and no stored group', async () => {
    mockServer();
    renderAt('/g');
    await expectHeading({ name: en.screens.join.invalidTitle });
  });

  it('offers a retry when there is no signal, and the retry works', async () => {
    let down = true;
    mockServer({ fail: () => down });
    await openLink();
    const user = userEvent.setup();
    renderAt('/g');
    await expectHeading({ name: en.screens.join.unreachableTitle });
    down = false;
    await user.click(screen.getByRole('button', { name: en.common.tryAgain }));
    await expectHeading({ level: 1, name: en.common.whoAreYou });
  });

  it('rejects a log with a gap', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) =>
        Promise.resolve(
          String(input).includes('/events')
            ? json({ events: log.events.slice(1), next: 4, has_more: false, head_seq: 4 })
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
    await expectHeading({ name: en.screens.join.invalidTitle });
    expect(await getDb().groups.count()).toBe(0);
  });
});

describe('route guards', () => {
  it('sends a group screen to Landing when no group is known', async () => {
    renderAt('/expenses');
    await expectHeading({ level: 1, name: en.screens.landing.titleText });
  });

  it('sends a group screen to "Who are you" when no member is selected', async () => {
    await world().save({ me: null });
    const router = renderAt('/group');
    await expectHeading({ level: 1, name: en.common.whoAreYou });
    expect(router.state.location.pathname).toBe('/who');
  });

  it('sends "Who are you" to Landing when no group is known', async () => {
    renderAt('/who');
    await expectHeading({ level: 1, name: en.screens.landing.titleText });
  });

  it('lets a device with a chosen member open group screens', async () => {
    await log.save();
    renderAt('/expenses');
    await expectHeading({ level: 1, name: en.common.expenses });
  });
});

describe('Members: this device', () => {
  it('marks who this device is, and changes it from the same list', async () => {
    await log.save();
    const user = userEvent.setup();
    renderAt('/more/members');
    const members = await screen.findByRole('list', { name: en.members.listLabel });
    expect(
      within(members).getByRole('button', { name: en.members.manage('Ana') }),
    ).toHaveTextContent(en.common.thisDevice);

    await user.click(screen.getByRole('button', { name: en.screens.whoAreYou.changeEyebrow }));
    await expectHeading({ level: 1, name: en.common.whoAreYou });
    await user.click(await screen.findByRole('button', { name: /^Chloe/ }));

    const after = await screen.findByRole('list', { name: en.members.listLabel });
    await waitFor(() =>
      expect(
        within(after).getByRole('button', { name: en.members.manage('Chloe') }),
      ).toHaveTextContent(en.common.thisDevice),
    );
    expect((await getDb().groups.get(log.groupId))?.selected_member_id).toBe(log.ids.Chloe);
  });
});

describe('landing', () => {
  it('first visit: headline, value statement, numbered points, actions and link note', async () => {
    renderAt('/');
    const t = en.screens.landing;
    // The header pill names the app; the page heading says what it does, and is the only h1.
    await expectHeading({ level: 1, name: t.titleText });
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    const banner = screen.getByRole('banner');
    expect(within(banner).getByText(en.common.balance)).toBeVisible();
    expect(within(banner).getByRole('button', { name: t.switchTheme })).toBeVisible();
    expect(screen.getByText(t.valueStatement)).toBeVisible();
    const points = within(screen.getByRole('list', { name: t.pointsLabel })).getAllByRole(
      'listitem',
    );
    expect(points.map((p) => p.textContent)).toEqual(
      t.points.map((point, i) => `${String(i + 1).padStart(2, '0')}${point}`),
    );
    expect(screen.getByText(t.openLinkHint)).toBeVisible();
    expect(screen.getByRole('link', { name: en.common.createGroup })).toHaveAttribute(
      'href',
      '/new',
    );
    expect(screen.getByRole('link', { name: en.common.restoreABackup })).toBeVisible();
  });

  it('returning: lists the groups on this device with the balance, and opens one', async () => {
    await log.save();
    const t = en.screens.landing;
    const user = userEvent.setup();
    const router = renderAt('/');
    await expectHeading({ level: 1, name: t.yourGroups });
    const list = screen.getByRole('list', { name: t.groupsLabel });
    const row = within(list).getByRole('link', { name: /^Flat 12/ });
    expect(row).toHaveTextContent(/3 people/);
    expect(row).toHaveTextContent(/Settled|You owe|You are owed/);
    expect(within(list).getByRole('link', { name: en.common.createGroup })).toHaveAttribute(
      'href',
      '/new',
    );
    await user.click(row);
    await waitFor(() => expect(router.state.location.pathname).toBe('/group'));
  });

  describe('the total over all groups', () => {
    const t = en.screens.landing;
    /** Ana paid `amount` for Ben, so the group owes it to Ana. */
    const owed = (name: string, currency: string, amount: number) =>
      world({ name, currency, members: ['Ana', 'Ben'] }).expense({
        title: 'Taxi',
        payers: { Ana: amount },
        shares: { Ben: amount },
        currency,
      });
    /** The text of the page's head, once the list shows. */
    const head = async () => {
      renderAt('/');
      const title = await screen.findByRole('heading', { level: 1, name: t.yourGroups });
      return title.parentElement?.textContent;
    };

    it('nets what I owe in one group against what I am owed in another', async () => {
      await owed('Trip', 'GBP', 2450).save();
      await owed('Flat', 'GBP', 1600).save({ me: 'Ben' });
      const shown = await head();
      expect(shown).toContain(`${t.youAreOwed}${formatAmount(850, 'GBP')}`);
    });

    it('converts a group in another currency at the cached rate', async () => {
      const db = getDb();
      await db.fx_rates.bulkPut([{ date: '2026-01-05', base: 'EUR', quote: 'GBP', rate: '0.8' }]);
      await owed('Flat', 'GBP', 1000).save();
      await owed('Ski', 'GBP', 1000).save();
      await owed('Lisbon', 'EUR', 1000).save({ me: 'Ben' });
      expect(await head()).toContain(`${t.youAreOwed}${formatAmount(1200, 'GBP')}`);
    });

    it('leaves out an expense dated in the future', async () => {
      const later = { title: 'Hotel', payers: { Ana: 9000 }, shares: { Ben: 9000 } };
      await owed('Flat', 'GBP', 1000).save();
      await owed('Trip', 'GBP', 2000)
        .expense({ ...later, date: '2099-01-01' })
        .save();
      expect(await head()).toContain(`${t.youAreOwed}${formatAmount(3000, 'GBP')}`);
    });

    it('leaves out the demo group and a group where I have no name', async () => {
      const demo = { resets_at: '2026-12-07T18:00:00.000Z', reset_hours: 6 };
      await owed('Flat', 'GBP', 1000).save();
      await owed('Demo', 'GBP', 5000).save({ demo });
      await owed('New', 'GBP', 7000).save({ me: null });
      expect(await head()).not.toContain(t.youAreOwed);
    });
  });

  it('returning: a group without a picked name says "Who are you?" and opens it', async () => {
    await world().save({ me: null });
    const t = en.screens.landing;
    const user = userEvent.setup();
    const router = renderAt('/');
    await screen.findByRole('heading', { level: 1, name: t.yourGroups });
    const row = within(screen.getByRole('list', { name: t.groupsLabel })).getByRole('link', {
      name: /^Flat 12/,
    });
    expect(row).toHaveTextContent(en.common.whoAreYou);
    await user.click(row);
    await waitFor(() => expect(router.state.location.pathname).toBe('/who'));
  });
});
