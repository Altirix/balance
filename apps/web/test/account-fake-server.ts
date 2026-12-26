import { newId } from '@balance/schema';

/**
 * A fake of the account and member link routes of apps/api (D52), for screen tests. One account,
 * one group. The session header decides which member the request acts as.
 */
export class AccountServer {
  /** Sessions the server accepts, made on the device. */
  readonly sessions = new Set<string>();
  /** Member links: member ID to account owner ('me' or another). */
  readonly links = new Map<string, { owner: 'me' | 'other'; linked_on: string }>();
  readonly admins: string[] = [];
  readonly claims = new Map<string, string>();
  resets = new Map<
    string,
    {
      kind: 'vote' | 'timed';
      started_on: string;
      needed: number;
      voters: string[];
      due_at: string | null;
    }
  >();
  readonly log: { on: string; kind: string; member_id: string; actor_member_id: string | null }[] =
    [];
  passkeys = [
    { id: 1, label: 'This device', created_on: '2026-12-01', last_used_on: '2026-12-01' },
  ];
  recovery: string | null = null;
  pairCode: string | null = null;
  /** The device code a new device offers, and whether a signed-in device approved it. */
  deviceCode: { code: string; secret: string; label: string; approved: boolean } | null = null;
  /** Approve a device code as soon as it is offered, as if a signed-in device scanned it. */
  approveOnOffer = false;
  /** The check digits both devices get for an approved device code. */
  deviceCheck = '4719';
  accounts = true;
  /** The group token a new account needs (D64), or null where anyone may make one. */
  invite: string | null = null;
  /** SSO of the server (D57), or null for none. */
  sso: { name: string; only: boolean } | null = null;
  /** The SSO link of the account, or null. */
  ssoLink: { linked_on: string; last_used_on: string } | null = null;
  /** True: the account's sessions open the account screen only (SSO-only server, no link). */
  linkOnly = false;
  /** The session an SSO sign-in started with, until the provider sends the browser back. */
  ssoPending: string | null = null;
  /** Whether that sign-in asked for an existing account only. */
  ssoExistingOnly = false;
  /** The provider's sign-in page the start answers with. */
  readonly ssoUrl = 'https://idm.example.org/ui/oauth2?state=s';
  readonly calls: string[] = [];

  constructor(readonly groupId: string) {}

  private reply(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  private error(code: string, status: number): Response {
    return this.reply({ error: { code, message: 'x' } }, status);
  }

  private acting(session: string | null): string | null {
    if (session === null || !this.sessions.has(session)) return null;
    for (const [id, link] of this.links) if (link.owner === 'me') return id;
    return null;
  }

  private linkView(session: string | null) {
    return {
      member_links: [...this.links].map(([member_id, l]) => ({
        member_id,
        linked_on: l.linked_on,
        reset: this.resets.get(member_id) ?? null,
      })),
      acting_member_id: this.acting(session),
      admins: [...this.admins],
    };
  }

  private account() {
    return {
      account_id: '0190a4b2-7c3d-7e4f-8a1b-2c3d4e5f6000',
      created_on: '2026-12-01',
      passkeys: this.passkeys,
      sessions: this.sessions.size,
      sso: this.ssoLink,
      recovery: this.recovery !== null,
      link_only: this.linkOnly,
    };
  }

  private signIn(session: unknown): Response {
    this.sessions.add(String(session));
    return this.reply(this.account());
  }

  fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), 'http://local');
    const headers = new Headers(init?.headers);
    const session = headers.get('X-Account-Session');
    const body = typeof init?.body === 'string' && init.body !== '' ? JSON.parse(init.body) : {};
    const path = url.pathname.replace(/^\/v1/, '');
    this.calls.push(path);
    if (path === '/instance') {
      return this.reply({
        group_creation: 'open',
        demo: false,
        accounts: this.accounts,
        ...(this.sso === null ? {} : { sso: this.sso }),
      });
    }
    if (path.startsWith('/accounts')) return this.accountRoute(path, headers, body);
    const base = `/groups/${this.groupId}`;
    if (path === base) {
      return this.reply({
        id: this.groupId,
        name: 'Flat 12',
        base_currency: 'GBP',
        time_zone: 'Europe/London',
        head_seq: 1,
        pin_set: false,
        ...this.linkView(session),
      });
    }
    if (path === `${base}/security-log`) return this.reply({ entries: this.log });
    const m = /^\/groups\/[^/]+\/members\/([^/]+)\/(.+)$/.exec(path);
    if (m !== null) return this.memberRoute(m[1] as string, m[2] as string, session, body);
    return this.error('not_found', 404);
  };

  private accountRoute(path: string, headers: Headers, body: Record<string, unknown>) {
    const session = headers.get('X-Account-Session');
    const invited =
      this.invite === null || headers.get('Authorization') === `Bearer ${this.invite}`;
    const options = () => this.reply({ challenge_id: newId(), options: { challenge: 'x' } });
    // A new passkey's options also name the site, the person and the key types, as WebAuthn asks.
    const createOptions = () =>
      this.reply({
        challenge_id: newId(),
        options: {
          challenge: 'x',
          rp: { name: 'Balance' },
          user: { id: 'dQ', name: 'This device', displayName: 'This device' },
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        },
      });
    switch (path) {
      case '/accounts/options/create':
        if (!invited) return this.error('group_needed', 403);
        return createOptions();
      case '/accounts/options/sign-in':
        return options();
      case '/accounts':
        if (!invited) return this.error('group_needed', 403);
        this.recovery = String(body.recovery_code);
        return this.signIn(body.session);
      case '/accounts/sign-in':
        return this.signIn(body.session);
      case '/accounts/recover':
        if (body.recovery_code !== this.recovery) return this.error('code_incorrect', 403);
        this.recovery = String(body.new_recovery_code);
        return this.signIn(body.session);
      case '/accounts/pair':
        if (body.code !== this.pairCode) return this.error('code_incorrect', 403);
        this.pairCode = null;
        return this.signIn(body.session);
      case '/accounts/device-code':
        this.deviceCode = {
          code: String(body.code),
          secret: String(body.secret),
          label: String(body.label),
          approved: this.approveOnOffer,
        };
        return this.reply({ expires_in: 300 });
      case '/accounts/device-code/claim':
        return this.claimDevice(body);
      case '/accounts/sso/start':
        this.ssoPending = String(body.session);
        this.ssoExistingOnly = body.existing_only === true;
        return this.reply({ url: this.ssoUrl });
    }
    if (session === null || !this.sessions.has(session)) {
      return this.error('session_invalid', 401);
    }
    switch (path) {
      case '/accounts/me':
        return this.reply(this.account());
      case '/accounts/me/options/passkey':
        return createOptions();
      case '/accounts/me/passkeys':
        this.passkeys = [
          ...this.passkeys,
          {
            id: 2,
            label: String(body.label),
            created_on: '2026-12-13',
            last_used_on: '2026-12-13',
          },
        ];
        return this.reply(this.account());
      case '/accounts/me/recovery':
        this.recovery = String(body.recovery_code);
        return this.reply(this.account());
      case '/accounts/me/pair':
        this.pairCode = String(body.code);
        return this.reply({});
      case '/accounts/me/device-code/peek':
      case '/accounts/me/device-code/approve':
        return this.approveDevice(path, body);
      case '/accounts/me/sign-out':
        this.sessions.delete(session);
        return this.reply({});
      case '/accounts/me/delete':
        this.sessions.clear();
        return this.reply({});
      case '/accounts/me/sso/start':
        return this.reply({ url: this.ssoUrl });
      case '/accounts/me/sso/move':
        if (this.ssoLink === null) return this.error('no_sso', 409);
        this.passkeys = [];
        this.recovery = null;
        return this.reply(this.account());
      case '/accounts/me/sso/unlink':
        if (this.passkeys.length === 0) return this.error('last_way_in', 409);
        this.ssoLink = null;
        return this.reply(this.account());
    }
    const remove = /^\/accounts\/me\/passkeys\/(\d+)\/remove$/.exec(path);
    if (remove !== null) {
      if (this.passkeys.length <= 1) return this.error('last_passkey', 409);
      this.passkeys = this.passkeys.filter((p) => p.id !== Number(remove[1]));
      return this.reply(this.account());
    }
    return this.error('not_found', 404);
  }

  private approveDevice(path: string, body: Record<string, unknown>): Response {
    const device = this.deviceCode;
    if (device === null || device.code !== body.code || device.approved) {
      return this.error('code_incorrect', 403);
    }
    if (path.endsWith('/peek')) return this.reply({ label: device.label });
    device.approved = true;
    return this.reply({ check: this.deviceCheck });
  }

  private claimDevice(body: Record<string, unknown>): Response {
    const device = this.deviceCode;
    if (device === null || device.code !== body.code || device.secret !== body.secret) {
      return this.error('code_incorrect', 403);
    }
    if (!device.approved) return this.reply({ status: 'waiting' }, 202);
    this.deviceCode = null;
    this.sessions.add(String(body.session));
    return this.reply({ ...this.account(), check: this.deviceCheck });
  }

  private memberRoute(
    memberId: string,
    action: string,
    session: string | null,
    body: Record<string, unknown>,
  ): Response {
    const acting = this.acting(session);
    const signed = session !== null && this.sessions.has(session);
    const log = (kind: string) =>
      this.log.unshift({ on: '2026-12-13', kind, member_id: memberId, actor_member_id: acting });
    switch (action) {
      case 'link':
        if (!signed) return this.error('account_required', 403);
        if (this.admins.length > 0 && this.claims.get(memberId) !== body.claim_code) {
          return this.error('claim_needed', 403);
        }
        this.links.set(memberId, { owner: 'me', linked_on: '2026-12-13' });
        if (this.admins.length === 0) this.admins.push(memberId);
        log('linked');
        break;
      case 'unlink':
        this.links.delete(memberId);
        log('unlinked');
        break;
      case 'claim-link':
        this.claims.set(memberId, String(body.code));
        log('claim_link');
        break;
      case 'admin':
        this.admins.push(memberId);
        log('admin_added');
        break;
      case 'admin/leave':
        return this.error('last_admin', 409);
      case 'reset':
        this.resets.set(memberId, {
          kind: 'timed',
          started_on: '2026-12-13',
          needed: 0,
          voters: [],
          due_at: '2026-12-20T10:00:00.000Z',
        });
        log('reset_started');
        break;
      case 'reset/vote':
        return this.error('voted', 409);
      case 'reset/cancel':
        this.resets.delete(memberId);
        log('reset_cancelled');
        break;
      default:
        return this.error('not_found', 404);
    }
    return this.reply(this.linkView(session));
  }

  /** The provider signed the person in: the pending session now opens a linked account. */
  finishSsoSignIn(): void {
    if (this.ssoPending !== null) this.sessions.add(this.ssoPending);
    this.ssoPending = null;
    this.ssoLink = { linked_on: '2026-12-17', last_used_on: '2026-12-17' };
  }
}
