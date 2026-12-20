import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { getDb } from '../src/db/store';
import { buildGroupLink } from '../src/group/link';
import { en } from '../src/i18n/en';
import { GroupLinkSheet } from '../src/screens/security/GroupLinkSheet';
import { resetAll } from './helpers';
import { makeDevice, makeWorld, SYNC_TOKEN, type World } from './sync/support';

/*
 * The Group link sheet's "Get a new link?" step with the real database and rotation. Only the server is a fake: it
 * takes the new token, and sends everything else to the sync fake server. The stored row moves
 * on a moment after the server answers, so the sheet must not take the row it still has for the
 * new one.
 */

const s = en.security.link;

let w: World;

beforeEach(async () => {
  await resetAll();
  w = makeWorld();
  await makeDevice(w, w.ben, 'device-b', getDb());
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
    new URL(String(input), 'http://local').pathname.endsWith('/link')
      ? Promise.resolve(Response.json({ pin_set: false }))
      : w.server.fetch(input, init),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Every text the page showed from now on, one entry per change of the page. */
function watchPage(): string[] {
  const seen: string[] = [];
  const observer = new MutationObserver(() => seen.push(document.body.textContent ?? ''));
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  onTestFinished(() => observer.disconnect());
  return seen;
}

describe('group link sheet', () => {
  it('shows only the new link, never the replaced one, once the link is changed', async () => {
    render(<GroupLinkSheet groupId={w.groupId} returnRef={{ current: null }} onClose={() => {}} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: s.getNew }));
    const seen = watchPage();

    await user.click(await screen.findByRole('button', { name: s.confirm }));

    const pill = await screen.findByRole('button', { name: s.copy });
    const row = await getDb().groups.get(w.groupId);
    expect(row?.token).not.toBe(SYNC_TOKEN);
    expect(pill).toHaveTextContent(buildGroupLink(w.groupId, String(row?.token)));
    const oldLink = buildGroupLink(w.groupId, SYNC_TOKEN);
    expect(seen.filter((text) => text.includes(oldLink))).toEqual([]);
  });
});
