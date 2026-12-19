import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { keepSession, signedIn } from '../src/features/account/session';
import { startSsoSignIn } from '../src/features/account/account';
import { en } from '../src/i18n/en';
import { AccountServer } from './account-fake-server';
import { seedBalancesGroup } from './balances-seed';
import { resetAll } from './helpers';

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

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

async function signInHere() {
  server.sessions.add(SESSION);
  await keepSession(SESSION);
}

beforeEach(async () => {
  await resetAll();
  const seeded = await seedBalancesGroup({ names: ['Ana', 'Ben'], me: 'Ben' });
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
    await startSsoSignIn(undefined, go);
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
    renderAt('/account');
    expect(await screen.findByRole('button', { name: s.submit('Kanidm') })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: a.create.submit })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: s.olderHeading('Kanidm') })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: new RegExp(a.signIn.submit) })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: new RegExp(en.common.scanACode) }),
    ).not.toBeInTheDocument();
  });

  it('keeps the session when the provider signed the person in', async () => {
    await startSsoSignIn(undefined, () => undefined);
    server.passkeys = [];
    server.finishSsoSignIn();
    const router = renderAt('/account?sso=created');
    expect(await screen.findByText(s.results.created('Kanidm'))).toBeInTheDocument();
    await waitFor(() => expect(signedIn.get()).toBe(true));
    await waitFor(() => expect(router.state.location.search).toBe(''));
    // An account made through SSO has no app passkey and no recovery code.
    expect(await screen.findByText(s.linked('2026-12-17', '2026-12-17'))).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /^Passkeys/ })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: new RegExp(a.recovery.renew) }),
    ).not.toBeInTheDocument();
  });

  it('forgets the session and says why when the provider did not sign the person in', async () => {
    await startSsoSignIn(undefined, () => undefined);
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
