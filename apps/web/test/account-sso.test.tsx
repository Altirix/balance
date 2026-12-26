import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepSession, signedIn } from '../src/features/account/session';
import { startSsoSignIn } from '../src/features/account/account';
import { takeAutoSignIn } from '../src/features/account/auto-sign-in';
import { getDb } from '../src/db/store';
import { en } from '../src/i18n/en';
import { AccountServer } from './account-fake-server';
import { resetAll } from './helpers';
import { renderAt } from './render-at';
import { world } from './world';

vi.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: () => true,
  startRegistration: async () => ({ id: 'credential' }),
  startAuthentication: async () => ({ id: 'credential' }),
}));

/** SSO sign-in on the account screen (D57), against the fake server with Kanidm as provider. */

const a = en.account;
const s = en.account.sso;
const SESSION = 'AAAAAAAAAAAAAAAAAAAAAA';
let server: AccountServer;

async function signInHere() {
  server.sessions.add(SESSION);
  await keepSession(SESSION);
}

const starts = () => server.calls.filter((path) => path === '/accounts/sso/start').length;
const ssoButton = () => screen.findByRole('button', { name: s.submit('Kanidm') });

beforeEach(async () => {
  window.sessionStorage.clear();
  await resetAll();
  const seeded = await world({ members: ['Ana', 'Ben'] }).save({ me: 'Ben' });
  server = new AccountServer(seeded.groupId);
  server.sso = { name: 'Kanidm', only: false };
  vi.stubGlobal('fetch', server.fetch);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await resetAll();
});

describe('SSO sign-in (D57)', () => {
  it('leaves for the provider with a session made on this device', async () => {
    const go = vi.fn();
    await startSsoSignIn({ go });
    expect(go).toHaveBeenCalledWith(server.ssoUrl);
    expect(server.ssoPending).toMatch(/^[A-Za-z0-9_-]{22}$/);
    // Nothing is signed in until the provider sends the browser back.
    expect(signedIn.get()).toBe(false);
  });

  it('offers the provider next to the app passkeys when both are open', async () => {
    renderAt('/account');
    expect(await screen.findByRole('button', { name: s.submit('Kanidm') })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: s.createHeading('Kanidm') })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: a.create.submit })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: new RegExp(en.common.scanACode) }),
    ).toBeInTheDocument();
  });

  it('on an SSO-only server offers the provider, and to older accounts only the passkey or code', async () => {
    server.sso = { name: 'Kanidm', only: true };
    takeAutoSignIn();
    renderAt('/account');
    expect(await ssoButton()).toBeEnabled();
    expect(screen.queryByRole('button', { name: a.create.submit })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: s.olderHeading('Kanidm') })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: new RegExp(a.signIn.submit) })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: new RegExp(en.common.scanACode) }),
    ).not.toBeInTheDocument();
  });

  it('keeps the session when the provider signed the person in', async () => {
    await startSsoSignIn({ go: () => undefined });
    server.passkeys = [];
    server.finishSsoSignIn();
    const router = renderAt('/account?sso=created');
    expect(await screen.findByText(s.results.created('Kanidm'))).toBeInTheDocument();
    await waitFor(() => expect(signedIn.get()).toBe(true));
    await waitFor(() => expect(router.state.location.search).toBe(''));
    // An account made through SSO has no app passkey and no recovery code.
    expect(await screen.findByText(s.linked('17 Dec', '17 Dec'))).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /^Passkeys/ })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: new RegExp(a.recovery.renew) }),
    ).not.toBeInTheDocument();
  });

  it('forgets the session and says why when the provider did not sign the person in', async () => {
    await startSsoSignIn({ go: () => undefined });
    renderAt('/account?sso=not_allowed');
    expect(await screen.findByText(s.results.not_allowed('Kanidm'))).toBeInTheDocument();
    // The same session cannot be kept by a later, made-up return.
    cleanup();
    server.finishSsoSignIn();
    renderAt('/account?sso=signed_in');
    await screen.findByText(s.results.signed_in('Kanidm'));
    expect(signedIn.get()).toBe(false);
  });

  it('moves a linked passkey account to SSO only after a confirm', async () => {
    await signInHere();
    server.recovery = '0123456789ABCDEFGHJKMNPQR';
    server.ssoLink = { linked_on: '2026-12-17', last_used_on: '2026-12-17' };
    renderAt('/account');
    await userEvent.click(await screen.findByRole('button', { name: s.move.submit('Kanidm') }));
    const sheet = await screen.findByRole('alertdialog');
    expect(sheet).toHaveTextContent('1 passkey and your recovery code');
    await userEvent.click(screen.getByRole('button', { name: s.move.yes }));
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: /^Passkeys/ })).not.toBeInTheDocument(),
    );
    expect(server.passkeys).toEqual([]);
    expect(screen.queryByRole('button', { name: s.move.submit('Kanidm') })).not.toBeInTheDocument();
    // The way back to an app passkey stays on a server where both are open.
    expect(screen.getByRole('button', { name: s.addPasskeyToo })).toBeInTheDocument();
  });

  it('offers the link to a signed-in account with no link', async () => {
    await signInHere();
    renderAt('/account');
    await userEvent.click(await screen.findByRole('button', { name: s.link('Kanidm') }));
    expect(server.calls).toContain('/accounts/me/sso/start');
  });

  it('shows only the way to link to an older account on an SSO-only server', async () => {
    server.sso = { name: 'Kanidm', only: true };
    server.linkOnly = true;
    await signInHere();
    renderAt('/account');
    expect(await screen.findByText(s.linkOnly('Kanidm'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: s.link('Kanidm') })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /^Passkeys/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: a.signOut })).toBeInTheDocument();
  });
});

describe('an SSO-only server signs in and out (D57)', () => {
  beforeEach(() => {
    server.sso = { name: 'Kanidm', only: true };
  });

  it('goes to the provider by itself, once, and asks for an existing account', async () => {
    renderAt('/account');
    await waitFor(() => expect(server.ssoPending).not.toBeNull());
    expect(server.ssoExistingOnly).toBe(true);
    // Back without a session: no second trip, and the button may make an account.
    cleanup();
    renderAt('/account');
    await waitFor(async () => expect(await ssoButton()).toBeEnabled());
    expect(starts()).toBe(1);
    await userEvent.click(await ssoButton());
    await waitFor(() => expect(starts()).toBe(2));
    expect(server.ssoExistingOnly).toBe(false);
  });

  it('goes again once the server knew the session and it ended', async () => {
    takeAutoSignIn();
    await signInHere();
    renderAt('/account');
    await screen.findByRole('heading', { name: a.thisAccount });
    await waitFor(() => expect(server.calls).toContain('/accounts/me'));
    cleanup();
    server.sessions.clear();
    renderAt('/account');
    await waitFor(() => expect(starts()).toBe(1));
  });

  it.each(['no_account', 'not_allowed', 'unavailable'] as const)(
    'waits at the button after the answer %s',
    async (result) => {
      renderAt(`/account?sso=${result}`);
      expect(await screen.findByText(s.results[result]('Kanidm'))).toBeInTheDocument();
      expect(await ssoButton()).toBeEnabled();
      expect(starts()).toBe(0);
    },
  );

  it('drops the answer "no account" once an older account signed in', async () => {
    server.linkOnly = true;
    renderAt('/account?sso=no_account');
    expect(await screen.findByText(s.results.no_account('Kanidm'))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: new RegExp(a.signIn.submit) }));
    expect(await screen.findByRole('button', { name: s.link('Kanidm') })).toBeInTheDocument();
    expect(screen.queryByText(s.results.no_account('Kanidm'))).not.toBeInTheDocument();
  });

  it('stays on a signed-in device that opens before its session was read', async () => {
    server.sessions.add(SESSION);
    await getDb().meta.put({ key: 'account_session', value: SESSION });
    renderAt('/account');
    expect(await screen.findByRole('heading', { name: a.thisAccount })).toBeInTheDocument();
    expect(starts()).toBe(0);
  });

  it('waits at the button when the browser keeps nothing', async () => {
    const blocked = vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new Error('blocked');
    });
    renderAt('/account');
    expect(await ssoButton()).toBeEnabled();
    expect(starts()).toBe(0);
    blocked.mockRestore();
  });

  it('has no sign-out of its own, and stays put after the account is deleted', async () => {
    server.ssoLink = { linked_on: '2026-12-17', last_used_on: '2026-12-17' };
    await signInHere();
    renderAt('/account');
    expect(await screen.findByText(s.linked('17 Dec', '17 Dec'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: a.signOut })).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: new RegExp(`^${en.common.deleteAccount}`) }),
    );
    await userEvent.click(await screen.findByRole('button', { name: a.remove.yes }));
    expect(await ssoButton()).toBeEnabled();
    expect(starts()).toBe(0);
  });
});

it('stays at its own ways in, and keeps its sign-out, where SSO is one of them', async () => {
  renderAt('/account');
  expect(await ssoButton()).toBeEnabled();
  expect(starts()).toBe(0);
  cleanup();
  await signInHere();
  renderAt('/account');
  expect(await screen.findByRole('button', { name: a.signOut })).toBeInTheDocument();
});
