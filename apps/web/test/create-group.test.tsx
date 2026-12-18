import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CreateGroupRequest, GroupToken, StoredEvent } from '@balance/schema';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { getActiveGroupId } from '../src/db/identity';
import { getDb } from '../src/db/schema';
import { deviceTimeZone } from '../src/group/events';
import { loadEvents } from '../src/group/local';
import { en } from '../src/i18n/en';
import { json, resetAll, GROUP_HOME_TITLE, expectHeading, chooseOption } from './helpers';

const s = en.screens.createGroup;

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

/** Mock the create route. It answers like the server: one inserted result for each event. */
function mockCreate(status = 201) {
  const fn = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
    if (status !== 201) return Promise.resolve(json({ error: { code: 'internal_error' } }, status));
    const body = JSON.parse(String(init?.body)) as { events: { id: string }[] };
    const groupId = (body.events[0] as unknown as { group_id: string }).group_id;
    return Promise.resolve(
      json(
        {
          group_id: groupId,
          head_seq: body.events.length,
          results: body.events.map((e, i) => ({
            id: e.id,
            status: 'inserted',
            seq: i + 1,
            conflict: false,
            code: null,
            reason: null,
          })),
        },
        201,
      ),
    );
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

beforeEach(resetAll);
afterEach(() => {
  vi.unstubAllGlobals();
  return resetAll();
});

async function fillForm(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText(en.common.groupName), 'Flat 12');
  await chooseOption(screen.getByLabelText(s.baseCurrency), /^EUR/, user);
  await user.type(screen.getByLabelText(en.common.yourName), 'Ana');
  await user.click(screen.getByRole('button', { name: en.common.addAMember }));
  await user.type(screen.getByLabelText(s.otherMemberLabel(1)), 'Ben{Enter}');
  await user.type(screen.getByLabelText(s.otherMemberLabel(2)), 'Chloe');
}

describe('create group', () => {
  it('builds valid events, stores token and identity locally, then shows the share step', async () => {
    const fetchMock = mockCreate();
    const user = userEvent.setup();
    const router = renderAt('/new');
    await fillForm(user);
    expect(screen.getByLabelText(en.common.timeZone)).toHaveTextContent(deviceTimeZone());
    await user.click(screen.getByRole('button', { name: en.common.createGroup }));

    await expectHeading({ name: s.shareTitle });

    // The request: client token as Bearer, valid body, token not in the body.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/v1/groups');
    const bearer = (init.headers as Record<string, string>).Authorization?.replace('Bearer ', '');
    expect(GroupToken.safeParse(bearer).success).toBe(true);
    const sent = JSON.parse(String(init.body));
    expect(String(init.body)).not.toContain(bearer);
    const request = CreateGroupRequest.parse(sent);
    expect(request.events.map((e) => e.type)).toEqual([
      'group.created',
      'member.added',
      'member.added',
      'member.added',
    ]);
    const [created, ana, ben, chloe] = request.events;
    expect(created?.type === 'group.created' && created.payload).toEqual({
      name: 'Flat 12',
      base_currency: 'EUR',
      time_zone: deviceTimeZone(),
    });
    expect([ana, ben, chloe].map((e) => e?.type === 'member.added' && e.payload.name)).toEqual([
      'Ana',
      'Ben',
      'Chloe',
    ]);

    // Stored: group row with token and chosen creator, confirmed events, active group.
    const db = getDb();
    const row = await db.groups.get(created!.group_id);
    expect(row).toMatchObject({
      token: bearer,
      name: 'Flat 12',
      base_currency: 'EUR',
      selected_member_id: ana?.entity_id,
      cursor_seq: 4,
    });
    expect(await getActiveGroupId()).toBe(created?.group_id);
    const stored = await loadEvents(created!.group_id);
    expect(stored.map((e) => e.seq)).toEqual([1, 2, 3, 4]);
    stored.forEach((e) => expect(StoredEvent.safeParse(e).success).toBe(true));
    expect(await db.outbox.count()).toBe(0);

    // The token is in IndexedDB only, not in Web Storage or the address bar.
    expect(JSON.stringify({ ...window.localStorage, ...window.sessionStorage })).not.toContain(
      bearer!,
    );
    expect(window.location.href).not.toContain(bearer!);
    expect(router.state.location.pathname).toBe('/new');

    // The share link has the token and group ID in the fragment.
    const link = screen.getByRole('button', { name: s.shareCopy }).textContent ?? '';
    const parsed = new URL(link);
    expect(parsed.pathname).toBe('/g');
    expect(parsed.search).toBe('');
    expect(new URLSearchParams(parsed.hash.slice(1)).get('t')).toBe(bearer);
    expect(new URLSearchParams(parsed.hash.slice(1)).get('g')).toBe(created?.group_id);
  });

  it('copies the link, offers the share sheet, and continues to group home', async () => {
    mockCreate();
    const share = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    const router = renderAt('/new');
    await user.type(await screen.findByLabelText(en.common.groupName), 'Trip');
    await user.type(screen.getByLabelText(en.common.yourName), 'Ana');
    await user.click(screen.getByRole('button', { name: en.common.createGroup }));
    await screen.findByRole('heading', { name: s.shareTitle });

    const link = screen.getByRole('button', { name: s.shareCopy }).textContent ?? '';
    await user.click(screen.getByRole('button', { name: s.shareCopy }));
    expect(writeText).toHaveBeenCalledWith(link);
    expect(await screen.findByText(en.common.linkCopied)).toBeVisible();

    await user.click(screen.getByRole('button', { name: en.common.shareLink }));
    expect(share).toHaveBeenCalledWith(expect.objectContaining({ url: link }));

    await user.click(screen.getByRole('button', { name: s.shareContinue }));
    await expectHeading({ level: 1, name: GROUP_HOME_TITLE });
    expect(router.state.location.pathname).toBe('/group');
    Reflect.deleteProperty(navigator, 'share');
  });

  it('hides the share button when the browser has no Web Share API', async () => {
    mockCreate();
    const user = userEvent.setup();
    renderAt('/new');
    await user.type(await screen.findByLabelText(en.common.groupName), 'Trip');
    await user.type(screen.getByLabelText(en.common.yourName), 'Ana');
    await user.click(screen.getByRole('button', { name: en.common.createGroup }));
    await screen.findByRole('heading', { name: s.shareTitle });
    expect(screen.queryByRole('button', { name: en.common.shareLink })).not.toBeInTheDocument();
  });

  it('adds member rows, counts the named ones and removes a row with ×', async () => {
    const user = userEvent.setup();
    renderAt('/new');
    const heading = await screen.findByRole('heading', { name: /^Members/ });
    expect(heading).toHaveTextContent(s.people(1));
    await user.click(screen.getByRole('button', { name: en.common.addAMember }));
    expect(screen.getByLabelText(s.otherMemberLabel(1))).toHaveFocus();
    await user.keyboard('Ben{Enter}Chloe');
    expect(heading).toHaveTextContent(s.people(3));
    await user.click(screen.getByRole('button', { name: s.removeMember('Ben') }));
    expect(screen.getByLabelText(s.otherMemberLabel(1))).toHaveValue('Chloe');
    expect(heading).toHaveTextContent(s.people(2));
  });

  it('lists common currencies first and defaults the time zone to the device zone', async () => {
    renderAt('/new');
    await userEvent.click(await screen.findByLabelText(s.baseCurrency));
    const groups = within(screen.getByRole('listbox')).getAllByRole('group');
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual([
      en.common.commonCurrencies,
      en.common.allCurrencies,
    ]);
    expect(within(groups[0]!).getAllByRole('option')[0]).toHaveTextContent(/^GBP/);
    expect(within(groups[1]!).queryByRole('option', { name: /^GBP/ })).not.toBeInTheDocument();
  });

  it('shows field errors and sends nothing when required names are missing', async () => {
    const fetchMock = mockCreate();
    const user = userEvent.setup();
    renderAt('/new');
    await user.click(await screen.findByRole('button', { name: en.common.createGroup }));
    expect(screen.getByText(s.errorName)).toBeVisible();
    expect(screen.getByText(s.errorYourName)).toBeVisible();
    expect(screen.getByLabelText(en.common.groupName)).toBeInvalid();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('retries a failed create with the same group ID, token and events', async () => {
    const user = userEvent.setup();
    const failing = vi.fn(() => Promise.reject(new TypeError('offline')));
    vi.stubGlobal('fetch', failing);
    renderAt('/new');
    await user.type(await screen.findByLabelText(en.common.groupName), 'Trip');
    await user.type(screen.getByLabelText(en.common.yourName), 'Ana');
    await user.click(screen.getByRole('button', { name: en.common.createGroup }));
    expect(await screen.findByRole('alert')).toHaveTextContent(s.errorFailed);
    expect(await getDb().groups.count()).toBe(0);

    const ok = mockCreate();
    await user.click(screen.getByRole('button', { name: en.common.createGroup }));
    await screen.findByRole('heading', { name: s.shareTitle });

    const first = failing.mock.calls[0] as unknown as [string, RequestInit];
    const second = ok.mock.calls[0] as unknown as [string, RequestInit];
    expect(second[1].body).toBe(first[1].body);
    expect((second[1].headers as Record<string, string>).Authorization).toBe(
      (first[1].headers as Record<string, string>).Authorization,
    );
  });

  it('shows a plain error when the server refuses', async () => {
    mockCreate(500);
    const user = userEvent.setup();
    renderAt('/new');
    await user.type(await screen.findByLabelText(en.common.groupName), 'Trip');
    await user.type(screen.getByLabelText(en.common.yourName), 'Ana');
    await user.click(screen.getByRole('button', { name: en.common.createGroup }));
    expect(await screen.findByRole('alert')).toHaveTextContent(s.errorFailed);
    expect(screen.getByRole('alert')).not.toHaveTextContent('500');
  });
});
