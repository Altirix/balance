import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { newId } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getGroup } from '../src/api/client';
import { consumeLinkToken, PENDING_GRANT_KEY } from '../src/app/link-token';
import { getActiveGroupId, setActiveGroupId } from '../src/db/identity';
import { getDb } from '../src/db/store';
import { LOCK_NAME_PREFIX } from '../src/sync/constants';
import { SCAN_DRAFT_STORAGE_PREFIX } from '../src/features/scan/constants';
import { buildGroupLink } from '../src/group/link';
import { leaveGroupOnDevice, recoverCredentials, rotateLink, setPin } from '../src/group/security';
import { en } from '../src/i18n/en';
import { activeEngine } from '../src/state/sync-status';
import { startSync } from '../src/sync/runtime';
import { resetAll, expectHeading } from './helpers';
import { FakeServer } from './sync/fake-server';
import {
  makeDevice,
  makeWorld,
  outbox,
  queue,
  settlementEvent,
  SYNC_TOKEN,
  type World,
} from './sync/support';
import { renderAt } from './render-at';

const PIN = '482916';
const sec = en.security;
const wait = { timeout: 4000, interval: 10 };

/** One request as the server saw it. */
interface Seen {
  url: string;
  headers: Headers;
  body: string;
}

/**
 * The sync fake server plus the PIN and link routes of apps/api: a PIN, grants for each device,
 * `pin_required` without a grant, and token rotation that revokes every grant. `loseNext` makes
 * the next PIN or link call do its work and then lose the answer.
 */
class SecureServer {
  pin: string | null = null;
  readonly grants = new Map<string, string>();
  loseNext = false;
  /** While set, a link call waits for it before it does its work. */
  holdLink: Promise<void> | null = null;
  readonly seen: Seen[] = [];
  constructor(readonly inner: FakeServer) {}

  private reply(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  private error(code: string, status: number): Response {
    return this.reply({ error: { code, message: 'x' } }, status);
  }

  fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), 'http://local');
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === 'string' ? init.body : '';
    this.seen.push({ url: url.href, headers, body });
    const base = `/v1/groups/${this.inner.groupId}`;
    if (!url.pathname.startsWith(base)) return this.error('unauthorized', 401);
    if (headers.get('Authorization') !== `Bearer ${this.inner.token}`) {
      return this.error('unauthorized', 401);
    }
    const path = url.pathname.slice(base.length);
    const data = body === '' ? {} : (JSON.parse(body) as Record<string, string>);
    if (path === '/unlock') {
      if (this.pin === null) return this.reply({ pin_set: false });
      if (data.pin !== this.pin) return this.error('pin_incorrect', 403);
      this.grants.set(String(data.device_id), String(data.grant));
      return this.done({ pin_set: true });
    }
    const grant = headers.get('X-Pin-Grant');
    if (this.pin !== null && (grant === null || ![...this.grants.values()].includes(grant))) {
      return this.error('pin_required', 403);
    }
    if (path === '/pin') {
      if (this.pin !== null && data.current_pin !== this.pin)
        return this.error('pin_incorrect', 403);
      this.pin = String(data.new_pin);
      this.grants.clear();
      this.grants.set(String(data.device_id), String(data.grant));
      return this.done({ pin_set: true });
    }
    if (path === '/pin/remove') {
      if (data.current_pin !== this.pin) return this.error('pin_incorrect', 403);
      this.pin = null;
      this.grants.clear();
      return this.done({ pin_set: false });
    }
    if (path === '/link') {
      if (this.holdLink !== null) await this.holdLink;
      if (data.token !== this.inner.token) {
        this.inner.token = String(data.token);
        this.grants.clear();
        if (this.pin !== null) this.grants.set(String(data.device_id), String(data.grant));
      }
      return this.done({ pin_set: this.pin !== null });
    }
    if (path === '') {
      return this.reply({
        id: this.inner.groupId,
        name: 'Flat 12',
        base_currency: 'GBP',
        time_zone: 'Europe/London',
        head_seq: this.inner.log.length,
        pin_set: this.pin !== null,
      });
    }
    return this.inner.fetch(input, init);
  };

  private done(body: unknown): Response {
    if (this.loseNext) {
      this.loseNext = false;
      throw new TypeError('Network connection lost');
    }
    return this.reply(body);
  }
}

let w: World;
let server: SecureServer;
let stop: () => void = () => {};

function settle(amount: number) {
  return settlementEvent(w, {
    type: 'settlement.created',
    id: newId(),
    author: w.ben,
    device: 'device-b',
    base: 0,
    from: w.ben,
    to: w.ana,
    amount,
  });
}

/** Device B (Ben) on the shared database, as the active group. */
async function deviceB() {
  const db = getDb();
  await makeDevice(w, w.ben, 'device-b', db);
  await setActiveGroupId(w.groupId, db);
  return db;
}

/** No request URL may hold a token, a grant, or a PIN. */
function expectNoSecretInUrls(secrets: string[]) {
  for (const s of server.seen) {
    for (const secret of secrets) expect(s.url).not.toContain(secret);
  }
}

beforeEach(async () => {
  await resetAll();
  w = makeWorld();
  server = new SecureServer(w.server);
  vi.stubGlobal('fetch', server.fetch);
});

afterEach(() => {
  stop();
  stop = () => {};
  vi.unstubAllGlobals();
});

describe('API client', () => {
  it('sends the grant in a header only when there is one, and tells a PIN request from a bad link', async () => {
    const db = await deviceB();
    server.pin = PIN;
    const err = await getGroup(w.groupId, SYNC_TOKEN).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).isPinRequired).toBe(true);
    expect((err as ApiError).isAccessDenied).toBe(false);
    expect(server.seen.at(-1)?.headers.has('X-Pin-Grant')).toBe(false);
    server.grants.set('device-b', 'G'.repeat(21) + 'A');
    const info = await getGroup(w.groupId, { token: SYNC_TOKEN, grant: 'G'.repeat(21) + 'A' });
    expect(info.pin_set).toBe(true);
    expect(server.seen.at(-1)?.headers.get('X-Pin-Grant')).toBe('G'.repeat(21) + 'A');
    expect(await db.groups.count()).toBe(1);
  });
});

describe('join with a PIN', () => {
  it('asks for the PIN, refuses a wrong one, and stores the grant after the right one', async () => {
    server.pin = PIN;
    window.history.replaceState(null, '', `/g#t=${SYNC_TOKEN}&g=${w.groupId}`);
    await consumeLinkToken();
    renderAt('/g');
    const user = userEvent.setup();

    await expectHeading({ name: sec.unlock.title });
    const field = screen.getByLabelText(en.common.groupPin);
    expect(field).toHaveAttribute('type', 'password');
    expect(field).toHaveAttribute('inputmode', 'numeric');
    await user.type(field, '111111');
    await user.click(screen.getByRole('button', { name: sec.unlock.submit }));
    expect(await screen.findByText(sec.pin.errorIncorrect)).toBeVisible();

    await user.type(screen.getByLabelText(en.common.groupPin), PIN);
    await user.click(screen.getByRole('button', { name: sec.unlock.submit }));
    await expectHeading({ name: en.common.whoAreYou });

    const row = await getDb().groups.get(w.groupId);
    expect(row?.token).toBe(SYNC_TOKEN);
    expect(row?.pin_set).toBe(true);
    expect(row?.grant).toBe(server.grants.values().next().value);
    expect(await getDb().meta.get(PENDING_GRANT_KEY)).toBeUndefined();
    expectNoSecretInUrls([SYNC_TOKEN, PIN, String(row?.grant)]);
  });
});

describe('link rotation', () => {
  it('moves this device to the new token, keeps the outbox, and cuts off the old token', async () => {
    const db = await deviceB();
    await queue(db, settle(100));
    const result = await rotateLink(w.groupId);
    expect(result).toEqual({ kind: 'done', pinSet: false });
    const row = await db.groups.get(w.groupId);
    expect(row?.token).not.toBe(SYNC_TOKEN);
    expect(row?.token).toMatch(/^[A-Za-z0-9_-]{21}[AQgw]$/);
    expect(row?.token).toBe(server.inner.token);
    expect(row?.next_token).toBeNull();
    expect(row?.grant).toBeNull();
    expect(await outbox(db)).toHaveLength(1);
    await expect(getGroup(w.groupId, SYNC_TOKEN)).rejects.toMatchObject({ status: 401 });
    // The rotation call sends the new token in the body, never in the URL.
    const call = server.seen.find((s) => s.url.endsWith('/link'));
    expect(call?.body).toContain(String(row?.token));
    expectNoSecretInUrls([SYNC_TOKEN, String(row?.token)]);
  });

  it('is retry safe: a lost answer loses no key, and sync settles it', async () => {
    const db = await deviceB();
    server.pin = PIN;
    server.grants.set('device-b', 'B'.repeat(21) + 'A');
    await db.groups.update(w.groupId, { grant: 'B'.repeat(21) + 'A', pin_set: true });
    server.loseNext = true;
    expect(await rotateLink(w.groupId)).toEqual({ kind: 'unreachable' });
    // The server swapped the token; this device still has the old one and the saved new pair.
    let row = await db.groups.get(w.groupId);
    expect(row?.token).toBe(SYNC_TOKEN);
    expect(row?.next_token).toBe(server.inner.token);

    // Sync meets 401 with the old token, settles the saved pair, and pushes the outbox.
    const queued = settle(200);
    await queue(db, queued);
    stop = startSync(db, { lockMode: 'lease' });
    await vi.waitFor(() => expect(server.inner.pushedIds).toContain(queued.id), wait);
    row = await db.groups.get(w.groupId);
    expect(row?.token).toBe(server.inner.token);
    expect(row?.grant).toBe(server.grants.get('device-b'));
    expect(row?.next_token).toBeNull();
    expect(activeEngine.get()?.status.get().linkInvalid).toBe(false);
  });

  it('a second tap after a lost answer does not rotate twice', async () => {
    const db = await deviceB();
    server.loseNext = true;
    expect(await rotateLink(w.groupId)).toEqual({ kind: 'unreachable' });
    const first = server.inner.token;
    expect(await rotateLink(w.groupId)).toEqual({ kind: 'done', pinSet: false });
    expect(server.inner.token).toBe(first);
    expect((await db.groups.get(w.groupId))?.token).toBe(first);
  });

  it('R8: a check that reaches the server before the rotation commits keeps the saved pair', async () => {
    const db = await deviceB();
    let release!: () => void;
    server.holdLink = new Promise<void>((r) => {
      release = r;
    });
    const rotating = rotateLink(w.groupId);
    await vi.waitFor(() => expect(server.seen.some((s) => s.url.endsWith('/link'))).toBe(true));
    // Sync meets a 401 meanwhile and checks the saved pair: the server has not swapped yet.
    const saved = (await db.groups.get(w.groupId))?.next_token;
    expect(saved).toBeTruthy();
    expect(await recoverCredentials(w.groupId, db)).toBe('unknown');
    expect((await db.groups.get(w.groupId))?.next_token).toBe(saved);
    // The rotation commits, and its answer is lost.
    server.loseNext = true;
    release();
    expect(await rotating).toEqual({ kind: 'unreachable' });
    expect(server.inner.token).toBe(saved);
    // No key was lost: the next check promotes the saved pair.
    expect(await recoverCredentials(w.groupId, db)).toBe('promoted');
    expect((await db.groups.get(w.groupId))?.token).toBe(saved);
  });

  it('R8: a refusal after the server answered the call drops the pair', async () => {
    const db = await deviceB();
    const pair = { next_token: 'C'.repeat(21) + 'A', next_grant: null };
    await db.groups.update(w.groupId, { ...pair, next_call_until: Date.now() + 60_000 });
    expect(await recoverCredentials(w.groupId, db)).toBe('unknown');
    expect((await db.groups.get(w.groupId))?.next_token).toBe(pair.next_token);
    await db.groups.update(w.groupId, { next_call_until: null });
    expect(await recoverCredentials(w.groupId, db)).toBe('dropped');
  });

  it('drops a saved pair that the server never took', async () => {
    const db = await deviceB();
    await db.groups.update(w.groupId, { next_token: 'C'.repeat(21) + 'A', next_grant: null });
    expect(await recoverCredentials(w.groupId, db)).toBe('dropped');
    const row = await db.groups.get(w.groupId);
    expect(row?.token).toBe(SYNC_TOKEN);
    expect(row?.next_token).toBeNull();
  });
});

describe('Settings', () => {
  it('sets a PIN and keeps this device unlocked; honest wording', async () => {
    const db = await deviceB();
    renderAt('/more');
    const user = userEvent.setup();
    // The Group PIN row says None, and opens the PIN sheet (card-reuse sheet 02).
    const pinRow = await screen.findByRole('button', { name: /^Group PIN/ });
    await waitFor(() => expect(pinRow).toHaveTextContent(en.screens.settings.pinOff));
    await user.click(pinRow);
    await expectHeading({ name: en.common.groupPin });
    expect(screen.getByText(sec.pin.about)).toBeVisible();
    expect(sec.pin.about).toContain('does not encrypt');
    // No PIN yet: the sheet opens on the Set a PIN card (board SettingsPin).
    await user.type(await screen.findByLabelText(sec.pin.new), PIN);
    await user.type(screen.getByLabelText(sec.pin.again), '482917');
    await user.click(screen.getByRole('button', { name: sec.pin.set }));
    expect(await screen.findByText(sec.pin.errorMatch)).toBeVisible();
    await user.clear(screen.getByLabelText(sec.pin.again));
    await user.type(screen.getByLabelText(sec.pin.again), PIN);
    await user.click(screen.getByRole('button', { name: sec.pin.set }));
    expect(await screen.findByText(sec.pin.doneSet)).toBeVisible();
    // With a PIN the card offers Change, and Remove one tap away.
    expect(await screen.findByLabelText(sec.pin.current)).toBeVisible();
    expect(screen.getByRole('button', { name: sec.pin.remove })).toBeVisible();
    expect(server.pin).toBe(PIN);
    const row = await db.groups.get(w.groupId);
    expect(row?.grant).toBe(server.grants.get('device-b'));
    // Changing needs the current PIN.
    expect(await setPin(w.groupId, '000000', '730215')).toEqual({ kind: 'incorrect' });
    expect(server.pin).toBe(PIN);
  });

  it('shows the group link as a QR code to scan and a pill to copy', async () => {
    await deviceB();
    renderAt('/more');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /^Group link/ }));
    // Board SettingsLink: the link to join, made into a picture on this device.
    expect(await screen.findByRole('img', { name: sec.link.qrLabel })).toBeVisible();
    expect(
      screen.getByRole('button', { name: en.screens.createGroup.shareCopy }),
    ).toHaveTextContent(buildGroupLink(w.groupId, SYNC_TOKEN));
  });

  it('gets a new link from its sheet and shows it', async () => {
    const db = await deviceB();
    renderAt('/more');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /^Group link/ }));
    await user.click(await screen.findByRole('button', { name: sec.link.getNew }));
    // The sheet asks once (board SettingsLinkNew); the × keeps the old link.
    expect(await screen.findByText(sec.link.rotateAbout)).toBeVisible();
    await user.click(screen.getByRole('button', { name: sec.link.confirm }));
    expect(await screen.findByText(sec.link.done)).toBeVisible();
    // The link pill (D43) is a button that shows the link and copies it on tap.
    const pill = await screen.findByRole('button', { name: sec.link.copy });
    const row = await db.groups.get(w.groupId);
    expect(pill).toHaveTextContent(buildGroupLink(w.groupId, String(row?.token)));
    expect(row?.token).not.toBe(SYNC_TOKEN);
  });

  it('leaves the group on this device after a warning about unsent changes', async () => {
    const db = await deviceB();
    await queue(db, settle(300));
    const deviceId = (await db.meta.get('device_id'))?.value;
    const router = renderAt('/more');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /^Leave group on this device/ }));
    expect(await screen.findByText(sec.leave.confirmUnsynced(1))).toBeVisible();
    await user.click(screen.getByRole('button', { name: sec.leave.confirm }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(await db.groups.count()).toBe(0);
    expect(await db.events.count()).toBe(0);
    expect(await db.outbox.count()).toBe(0);
    expect(await getActiveGroupId(db)).toBeUndefined();
    // The device ID is not group data: it stays.
    expect((await db.meta.get('device_id'))?.value).toBe(deviceId);
  });

  it('R6, R9: leave deletes every attachment and file of the group and its sync lock row', async () => {
    const db = await deviceB();
    const other = newId();
    const blob = new Blob(['x']);
    // An attachment whose expense is not in the projection (not pulled yet, or deleted).
    await db.attachments.bulkPut([
      { id: 'a1', group_id: w.groupId, owner_id: newId(), state: 'local', data: null },
      { id: 'a2', group_id: other, owner_id: newId(), state: 'local', data: null },
    ]);
    await db.blobs.bulkPut([
      { attachment_id: 'a1', group_id: w.groupId, state: 'queued', blob },
      { attachment_id: 'a2', group_id: other, state: 'queued', blob },
    ]);
    const lock = `${LOCK_NAME_PREFIX}${w.groupId}`;
    await db.meta.bulkPut([
      { key: lock, value: { owner: 'tab', expires: Date.now() + 60_000 } },
      { key: `${LOCK_NAME_PREFIX}${other}`, value: { owner: 'tab', expires: 1 } },
    ]);
    await leaveGroupOnDevice(w.groupId, db);
    expect(await db.attachments.keys('id')).toEqual(['a2']);
    expect(await db.blobs.keys('attachment_id')).toEqual(['a2']);
    expect(await db.meta.get(lock)).toBeUndefined();
    expect(await db.meta.get(`${LOCK_NAME_PREFIX}${other}`)).toBeDefined();
  });

  it('leave clears the scan review draft of the group and keeps the draft of another group', async () => {
    const db = await deviceB();
    const other = newId();
    window.sessionStorage.setItem(`${SCAN_DRAFT_STORAGE_PREFIX}${w.groupId}`, '{"v":1}');
    window.sessionStorage.setItem(`${SCAN_DRAFT_STORAGE_PREFIX}${other}`, '{"v":1}');
    await leaveGroupOnDevice(w.groupId, db);
    expect(window.sessionStorage.getItem(`${SCAN_DRAFT_STORAGE_PREFIX}${w.groupId}`)).toBeNull();
    expect(window.sessionStorage.getItem(`${SCAN_DRAFT_STORAGE_PREFIX}${other}`)).not.toBeNull();
    window.sessionStorage.clear();
  });

  it('leave keeps other groups', async () => {
    const db = await deviceB();
    await db.groups.put({
      group_id: newId(),
      token: 'D'.repeat(21) + 'A',
      name: 'Other',
      base_currency: 'EUR',
      selected_member_id: null,
      cursor_seq: 0,
    });
    await leaveGroupOnDevice(w.groupId, db);
    expect(await db.groups.count()).toBe(1);
  });
});

describe('held device', () => {
  it('pastes the new link, enters the PIN, and its pending change syncs', async () => {
    const db = await deviceB();
    const queued = settle(400);
    await queue(db, queued);
    // Device A set a PIN and rotated the link while B was away.
    server.pin = PIN;
    server.inner.token = 'N'.repeat(21) + 'A';
    stop = startSync(db, { lockMode: 'lease' });
    renderAt('/group');
    const user = userEvent.setup();
    expect(await screen.findByText(en.syncNotices.linkInvalid)).toBeVisible();

    const field = await screen.findByLabelText(sec.paste.label);
    await user.type(field, 'not a link');
    await user.click(screen.getByRole('button', { name: en.common.useThisLink }));
    expect(await screen.findByText(sec.paste.errorInvalid)).toBeVisible();
    await user.clear(field);
    await user.type(field, buildGroupLink(newId(), server.inner.token, 'https://app.example'));
    await user.click(screen.getByRole('button', { name: en.common.useThisLink }));
    expect(await screen.findByText(sec.paste.errorOtherGroup)).toBeVisible();
    await user.clear(field);
    await user.type(field, buildGroupLink(w.groupId, server.inner.token, 'https://app.example'));
    await user.click(screen.getByRole('button', { name: en.common.useThisLink }));

    await expectHeading({ name: sec.unlock.title });
    await user.type(screen.getByLabelText(en.common.groupPin), PIN);
    await user.click(screen.getByRole('button', { name: sec.unlock.submit }));
    await vi.waitFor(() => expect(server.inner.pushedIds).toContain(queued.id), wait);
    const row = await db.groups.get(w.groupId);
    expect(row?.token).toBe(server.inner.token);
    expect(row?.selected_member_id).toBe(w.ben);
    await vi.waitFor(async () => expect(await outbox(db)).toEqual([]), wait);
    expectNoSecretInUrls([server.inner.token, PIN, String(row?.grant)]);
  });

  it('after a PIN change, the banner leads to the PIN screen and sync goes on', async () => {
    const db = await deviceB();
    server.pin = PIN;
    const queued = settle(500);
    await queue(db, queued);
    stop = startSync(db, { lockMode: 'lease' });
    renderAt('/group');
    const user = userEvent.setup();
    expect(await screen.findByText(sec.unlock.banner)).toBeVisible();
    await user.click(screen.getByRole('link', { name: sec.unlock.bannerAction }));
    expect(await screen.findByText(sec.unlock.again)).toBeVisible();
    await user.type(screen.getByLabelText(en.common.groupPin), PIN);
    await user.click(screen.getByRole('button', { name: sec.unlock.submit }));
    await vi.waitFor(() => expect(server.inner.pushedIds).toContain(queued.id), wait);
    expect(activeEngine.get()?.status.get().pinRequired).toBe(false);
  });
});
