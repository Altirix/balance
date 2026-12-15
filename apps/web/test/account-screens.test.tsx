import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatRecoveryCode } from '@balance/schema';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { getDb } from '../src/db/schema';
import { keepClaim, pendingApprove, pendingPair } from '../src/features/account/pending';
import { codeLink } from '../src/features/account/account';
import { keepSession, loadAccountSession, signedIn } from '../src/features/account/session';
import { en } from '../src/i18n/en';
import { AccountServer } from './account-fake-server';
import { seedBalancesGroup, type Seeded } from './balances-seed';
import { resetAll } from './helpers';

const getPasskey = vi.fn(async () => ({ id: 'credential' }));

vi.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: () => true,
  startRegistration: async () => ({ id: 'credential' }),
  startAuthentication: () => getPasskey(),
}));

const a = en.account;
const SESSION = 'AAAAAAAAAAAAAAAAAAAAAA';
let server: AccountServer;
let seeded: Seeded;

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

async function seed() {
  seeded = await seedBalancesGroup({ names: ['Ana', 'Ben', 'Chloe'], me: 'Ben' });
  server = new AccountServer(seeded.groupId);
  vi.stubGlobal('fetch', server.fetch);
}

async function signInHere() {
  server.sessions.add(SESSION);
  await keepSession(SESSION);
}

async function openMember(name: string) {
  renderAt('/more/members');
  await userEvent.click(await screen.findByRole('button', { name: en.members.manage(name) }));
  return screen.findByRole('region', { name: /^Account/ });
}

beforeEach(async () => {
  await resetAll();
  getPasskey.mockClear();
  await seed();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await resetAll();
});

describe('account screen (D52)', () => {
  it('creates an account and shows the recovery code once', async () => {
    renderAt('/account');
    await userEvent.click(await screen.findByRole('button', { name: a.create.submit }));
    const code = await screen.findByText(formatRecoveryCode(server.recovery ?? ''));
    expect(code).toBeInTheDocument();
    expect(signedIn.get()).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: a.recovery.saved }));
    expect(await screen.findByRole('heading', { name: /^Passkeys/ })).toBeInTheDocument();
  });

  it('signs in with a passkey and says so when the prompt is closed', async () => {
    getPasskey.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'NotAllowedError' }));
    renderAt('/account');
    await userEvent.click(await screen.findByRole('button', { name: new RegExp(a.signIn.submit) }));
    expect(await screen.findByRole('alert')).toHaveTextContent(a.errors.cancelled);
    await userEvent.click(screen.getByRole('button', { name: new RegExp(a.signIn.submit) }));
    expect(await screen.findByRole('heading', { name: /^Passkeys/ })).toBeInTheDocument();
  });

  it('refuses a wrong recovery code, then signs in with the right one', async () => {
    server.recovery = '0123456789ABCDEFGHJKMNPQR';
    renderAt('/account');
    await userEvent.click(
      await screen.findByRole('button', { name: new RegExp(en.common.useYourRecoveryCode) }),
    );
    const field = await screen.findByLabelText(en.common.recoveryCode);
    await userEvent.type(field, 'not a code');
    await userEvent.click(screen.getByRole('button', { name: a.recover.submit }));
    expect(await screen.findByRole('alert')).toHaveTextContent(a.recover.wrong);
    await userEvent.clear(field);
    await userEvent.type(field, '01234-56789-abcde-fghjk-mnpqr');
    await userEvent.click(screen.getByRole('button', { name: a.recover.submit }));
    expect(
      await screen.findByRole('heading', { name: en.common.recoveryCode }),
    ).toBeInTheDocument();
    expect(server.recovery).not.toBe('0123456789ABCDEFGHJKMNPQR');
  });

  it('signs in with a pairing code from a link, once', async () => {
    server.pairCode = SESSION;
    pendingPair.set(SESSION);
    renderAt('/account');
    await userEvent.click(await screen.findByRole('button', { name: a.pair.submit }));
    expect(await screen.findByRole('heading', { name: /^Passkeys/ })).toBeInTheDocument();
    await waitFor(() => expect(pendingPair.get()).toBeNull());
  });

  it('manages passkeys, devices, the recovery code, and signs out', async () => {
    await signInHere();
    renderAt('/account');
    await userEvent.click(await screen.findByRole('button', { name: a.passkeys.add }));
    const remove = await screen.findAllByRole('button', { name: /Remove the passkey/ });
    await userEvent.click(remove[0] as HTMLElement);
    await waitFor(() => expect(server.passkeys).toHaveLength(1));

    await userEvent.click(screen.getByRole('button', { name: new RegExp(a.device.show) }));
    expect(await screen.findByRole('img', { name: a.device.qrLabel })).toBeInTheDocument();
    expect(server.pairCode).not.toBeNull();
    await userEvent.click(screen.getByRole('button', { name: en.common.back }));

    await userEvent.click(screen.getByRole('button', { name: new RegExp(a.recovery.renew) }));
    expect(await screen.findByText(formatRecoveryCode(server.recovery ?? ''))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: a.recovery.saved }));

    await userEvent.click(await screen.findByRole('button', { name: a.signOut }));
    expect(
      await screen.findByRole('button', { name: new RegExp(a.signIn.submit) }),
    ).toBeInTheDocument();
    expect(await getDb().meta.get('account_session')).toBeUndefined();
  });

  it('shows a code on a new device, and signs in once it is approved', async () => {
    server.approveOnOffer = true;
    renderAt('/account');
    await userEvent.click(await screen.findByRole('button', { name: new RegExp(a.device.show) }));
    expect(await screen.findByRole('heading', { name: /^Passkeys/ })).toBeInTheDocument();
    expect(server.deviceCode).toBeNull();
  });

  it('shows the code and match code while it waits', async () => {
    renderAt('/account');
    await userEvent.click(await screen.findByRole('button', { name: new RegExp(a.device.show) }));
    expect(await screen.findByRole('img', { name: a.device.qrLabel })).toBeInTheDocument();
    expect(await screen.findByText(a.device.matchCode)).toBeInTheDocument();
    expect(screen.getByText(a.device.waiting)).toBeInTheDocument();
    expect(server.deviceCode?.approved).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: a.device.scanInstead }));
    expect(await screen.findByLabelText(a.scan.link)).toBeInTheDocument();
  });

  it('signs in on a new device by pasting a pairing link', async () => {
    server.pairCode = SESSION;
    renderAt('/account');
    await userEvent.click(
      await screen.findByRole('button', { name: new RegExp(en.common.scanACode) }),
    );
    expect(await screen.findByText(a.scan.noCamera)).toBeInTheDocument();
    const field = screen.getByLabelText(a.scan.link);
    await userEvent.type(field, 'not a link');
    await userEvent.click(screen.getByRole('button', { name: en.common.useThisLink }));
    expect(await screen.findByText(a.scan.wrongLink)).toBeInTheDocument();
    await userEvent.clear(field);
    await userEvent.type(field, codeLink('pair', SESSION, 'https://balance.test'));
    await userEvent.click(screen.getByRole('button', { name: en.common.useThisLink }));
    expect(await screen.findByRole('heading', { name: /^Passkeys/ })).toBeInTheDocument();
  });

  it('approves a new device from its pasted link, after the match code', async () => {
    await signInHere();
    server.deviceCode = { code: SESSION, secret: 'x', label: 'Firefox on Linux', approved: false };
    renderAt('/account');
    await userEvent.click(
      await screen.findByRole('button', { name: new RegExp(en.common.scanACode) }),
    );
    await userEvent.type(
      await screen.findByLabelText(a.scan.link),
      codeLink('approve', SESSION, 'https://balance.test'),
    );
    await userEvent.click(screen.getByRole('button', { name: en.common.useThisLink }));
    expect(await screen.findByText('Firefox on Linux')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: a.approve.yes }));
    expect(await screen.findByRole('status')).toHaveTextContent(a.approve.done('Firefox on Linux'));
    expect(server.deviceCode.approved).toBe(true);
  });

  it('opens a scanned approve link, and says so when the code is gone', async () => {
    await signInHere();
    pendingApprove.set(SESSION);
    renderAt('/account');
    expect(await screen.findByRole('heading', { name: a.approve.heading })).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent(a.approve.gone);
    await userEvent.click(screen.getByRole('button', { name: a.approve.no }));
    expect(await screen.findByRole('heading', { name: /^Passkeys/ })).toBeInTheDocument();
    expect(pendingApprove.get()).toBeNull();
  });

  it('deletes the account after a confirm', async () => {
    await signInHere();
    renderAt('/account');
    await userEvent.click(
      await screen.findByRole('button', { name: new RegExp(en.common.deleteAccount) }),
    );
    await userEvent.click(screen.getByRole('button', { name: a.remove.yes }));
    expect(
      await screen.findByRole('button', { name: new RegExp(a.signIn.submit) }),
    ).toBeInTheDocument();
  });

  it('forgets a session the server no longer knows', async () => {
    await keepSession(SESSION);
    renderAt('/account');
    expect(
      await screen.findByRole('button', { name: new RegExp(a.signIn.submit) }),
    ).toBeInTheDocument();
    expect(signedIn.get()).toBe(false);
  });

  it('says so when the server has no accounts', async () => {
    server.accounts = false;
    renderAt('/account');
    expect(await screen.findByText(a.unavailable)).toBeInTheDocument();
  });

  it('reads the stored session at start', async () => {
    await getDb().meta.put({ key: 'account_session', value: SESSION });
    await loadAccountSession();
    expect(signedIn.get()).toBe(true);
  });
});

describe('member account card (D52)', () => {
  it('asks a signed-out member to sign in, and shows the More link', async () => {
    const card = await openMember('Ben');
    expect(within(card).getByText(a.member.status.freeSelf[1])).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: a.member.linkSignIn })).toBeInTheDocument();
  });

  it('links this member as the first admin, then unlinks it', async () => {
    await signInHere();
    const card = await openMember('Ben');
    await userEvent.click(await within(card).findByRole('button', { name: a.member.link }));
    expect(await within(card).findByText(a.member.status.mine[1])).toBeInTheDocument();
    expect(within(card).getByText(a.member.admin)).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('button', { name: a.member.leaveAdmin }));
    expect(await within(card).findByRole('alert')).toHaveTextContent(a.member.lastAdmin);
    await userEvent.click(within(card).getByRole('button', { name: a.member.unlink }));
    const confirm = within(card).getAllByRole('button', { name: a.member.unlink });
    await userEvent.click(confirm[confirm.length - 1] as HTMLElement);
    expect(await within(card).findByText(a.member.status.freeSelf[1])).toBeInTheDocument();
  });

  it('lets an admin make a claim link and an admin', async () => {
    await signInHere();
    server.links.set(seeded.ids.Ben as string, { owner: 'me', linked_on: '2026-12-01' });
    server.links.set(seeded.ids.Chloe as string, { owner: 'other', linked_on: '2026-12-01' });
    server.admins.push(seeded.ids.Ben as string);
    const card = await openMember('Ana');
    await userEvent.click(await within(card).findByRole('button', { name: a.member.claimLink }));
    expect(
      await within(card).findByRole('button', { name: a.member.claimCopy }),
    ).toBeInTheDocument();
    expect(server.claims.has(seeded.ids.Ana as string)).toBe(true);
  });

  it('shows the details of another account read only, and runs a reset', async () => {
    await signInHere();
    server.links.set(seeded.ids.Ben as string, { owner: 'me', linked_on: '2026-12-01' });
    server.links.set(seeded.ids.Ana as string, { owner: 'other', linked_on: '2026-12-01' });
    server.admins.push(seeded.ids.Ben as string);
    const card = await openMember('Ana');
    expect(await within(card).findByText(a.member.status.other[1])).toBeInTheDocument();
    expect(screen.getByText(en.pay.handles.noneLocked)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.members.detail.saveName })).toBeNull();

    await userEvent.click(within(card).getByRole('button', { name: a.member.makeAdmin }));
    await waitFor(() => expect(server.admins).toContain(seeded.ids.Ana));
    await userEvent.click(within(card).getByRole('button', { name: a.reset.start }));
    const start = within(card).getAllByRole('button', { name: a.reset.start });
    await userEvent.click(start[start.length - 1] as HTMLElement);
    expect(await within(card).findByText(a.reset.timed)).toBeInTheDocument();
  });

  it('lets the owner cancel a reset of their member', async () => {
    await signInHere();
    server.links.set(seeded.ids.Ben as string, { owner: 'me', linked_on: '2026-12-01' });
    server.resets.set(seeded.ids.Ben as string, {
      kind: 'vote',
      started_on: '2026-12-13',
      needed: 2,
      voters: [seeded.ids.Chloe as string],
      due_at: null,
    });
    const card = await openMember('Ben');
    expect(await within(card).findByText(a.reset.mineWarning)).toBeInTheDocument();
    expect(within(card).getByText(new RegExp(a.reset.votes(1, 2)))).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('button', { name: a.reset.cancel }));
    await waitFor(() => expect(server.resets.size).toBe(0));
  });

  it('lets another linked member vote, and shows a refusal', async () => {
    await signInHere();
    server.links.set(seeded.ids.Ben as string, { owner: 'me', linked_on: '2026-12-01' });
    server.links.set(seeded.ids.Ana as string, { owner: 'other', linked_on: '2026-12-01' });
    server.resets.set(seeded.ids.Ana as string, {
      kind: 'vote',
      started_on: '2026-12-13',
      needed: 2,
      voters: [],
      due_at: null,
    });
    const card = await openMember('Ana');
    await userEvent.click(await within(card).findByRole('button', { name: a.reset.vote }));
    expect(await within(card).findByRole('alert')).toHaveTextContent(a.reset.errors.voted);
  });
});

describe('members list, claims, and Who are you (D52)', () => {
  it('shows the locked badge and the account activity', async () => {
    server.links.set(seeded.ids.Ana as string, { owner: 'other', linked_on: '2026-12-01' });
    server.log.push(
      {
        on: '2026-12-13',
        kind: 'linked',
        member_id: seeded.ids.Ana as string,
        actor_member_id: null,
      },
      {
        on: '2026-12-13',
        kind: 'reset_done',
        member_id: seeded.ids.Chloe as string,
        actor_member_id: null,
      },
    );
    renderAt('/more/members');
    expect(await screen.findByText(en.members.linkedBadge)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: a.log.show }));
    expect(
      await screen.findByText(a.log.kinds.linked(en.common.someone, 'Ana')),
    ).toBeInTheDocument();
    expect(
      screen.getByText(a.log.kinds.reset_done(en.common.balance, 'Chloe')),
    ).toBeInTheDocument();
  });

  it('claims a member with a claim link after sign-in', async () => {
    await signInHere();
    server.admins.push(seeded.ids.Ana as string);
    server.claims.set(seeded.ids.Chloe as string, SESSION);
    await keepClaim({
      groupId: seeded.groupId,
      memberId: seeded.ids.Chloe as string,
      code: SESSION,
    });
    renderAt('/more/members');
    expect(
      await screen.findByRole('heading', { name: a.claim.heading('Chloe') }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: a.claim.submit }));
    expect(await screen.findByText(a.claim.done('Chloe'))).toBeInTheDocument();
    expect(server.links.get(seeded.ids.Chloe as string)?.owner).toBe('me');
  });

  it('says when a claim link does not work', async () => {
    await signInHere();
    server.admins.push(seeded.ids.Ana as string);
    await keepClaim({
      groupId: seeded.groupId,
      memberId: seeded.ids.Chloe as string,
      code: SESSION,
    });
    renderAt('/more/members');
    await userEvent.click(await screen.findByRole('button', { name: a.claim.submit }));
    expect(await screen.findByText(a.claim.refused)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: en.common.notNow }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: a.claim.submit })).not.toBeInTheDocument(),
    );
  });

  it('shows More > Your account when the server offers accounts', async () => {
    renderAt('/more');
    expect(
      await screen.findByRole('link', { name: new RegExp(`^${en.common.yourAccount}`) }),
    ).toBeInTheDocument();
  });

  it('blocks picking a member of another account on Who are you', async () => {
    server.links.set(seeded.ids.Ana as string, { owner: 'other', linked_on: '2026-12-01' });
    const router = createMemoryRouter(routes, {
      initialEntries: [{ pathname: '/who', state: { change: true } }],
    });
    render(<App router={router} />);
    const locked = await screen.findByRole('button', {
      name: en.screens.whoAreYou.memberLocked('Ana'),
    });
    expect(locked).toBeDisabled();
    expect(screen.getByRole('link', { name: a.member.linkSignIn })).toBeInTheDocument();
  });

  it('asks the claimant to sign in first', async () => {
    await keepClaim({
      groupId: seeded.groupId,
      memberId: seeded.ids.Chloe as string,
      code: SESSION,
    });
    renderAt('/more/members');
    expect(await screen.findByRole('link', { name: a.claim.signIn })).toBeInTheDocument();
  });
});
