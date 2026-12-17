import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A small OpenID provider for the SSO tests (D53), shaped like Kanidm: the issuer path ends in the
 * client ID, PKCE S256 is required, ID tokens are ES256, and the client sends its secret with HTTP
 * basic auth. It runs on 127.0.0.1, so the API reaches it only with API_ENV=development.
 *
 * A test plays the person: it reads the sign-in address the API made, then calls `approve` for the
 * person who signs in. That returns the callback address the provider would send the browser to.
 */

const b64url = (data: Buffer | string) => Buffer.from(data).toString('base64url');

/** One person at the provider. */
export interface FakeUser {
  sub: string;
  groups?: string[];
}

/** Ways a misbehaving provider breaks its ID token, for the refusal tests. */
export interface TokenFault {
  issuer?: string;
  audience?: string;
  nonce?: string;
  /** Seconds from now; negative is already expired. */
  expiresIn?: number;
  /** Sign with a key the provider does not publish. */
  foreignKey?: boolean;
}

interface Grant {
  user: FakeUser;
  nonce: string;
  challenge: string;
  redirectUri: string;
}

export class FakeOidcProvider {
  readonly clientId = 'balance';
  readonly clientSecret = 'fake-client-secret';
  private server: Server | null = null;
  private port = 0;
  private readonly key = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  private readonly foreign = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  private readonly kid = b64url(randomBytes(8));
  private readonly grants = new Map<string, Grant>();
  /** The fault the next token has. */
  fault: TokenFault = {};
  /** Calls the token endpoint got, for the PKCE checks. */
  tokenCalls = 0;

  get issuer(): string {
    return `http://127.0.0.1:${this.port}/oauth2/openid/${this.clientId}`;
  }

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      void this.handle(req).then(([status, body]) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      });
    });
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', resolve));
    this.port = (this.server.address() as AddressInfo).port;
  }

  async stop(): Promise<void> {
    await new Promise((resolve) => this.server?.close(resolve));
  }

  /**
   * The person signs in at `authorizeUrl` (the address the API answered with). Returns the
   * callback address with a code. Throws when the request breaks a rule Kanidm keeps.
   */
  approve(authorizeUrl: string, user: FakeUser): URL {
    const url = new URL(authorizeUrl);
    const p = url.searchParams;
    if (url.origin + url.pathname !== `${this.origin()}/ui/oauth2`) {
      throw new Error(`sign-in page is not this provider: ${url.href}`);
    }
    if (p.get('client_id') !== this.clientId) throw new Error('wrong client_id');
    if (p.get('response_type') !== 'code') throw new Error('not the code flow');
    if (p.get('code_challenge_method') !== 'S256') throw new Error('PKCE S256 is required');
    if (!p.get('scope')?.split(' ').includes('openid')) throw new Error('openid scope missing');
    const code = b64url(randomBytes(16));
    this.grants.set(code, {
      user,
      nonce: p.get('nonce') ?? '',
      challenge: p.get('code_challenge') ?? '',
      redirectUri: p.get('redirect_uri') ?? '',
    });
    const back = new URL(p.get('redirect_uri') ?? '');
    back.searchParams.set('code', code);
    back.searchParams.set('state', p.get('state') ?? '');
    back.searchParams.set('iss', this.issuer);
    return back;
  }

  /** The person says no at the provider: the callback carries `access_denied`. */
  deny(authorizeUrl: string): URL {
    const p = new URL(authorizeUrl).searchParams;
    const back = new URL(p.get('redirect_uri') ?? '');
    back.searchParams.set('error', 'access_denied');
    back.searchParams.set('state', p.get('state') ?? '');
    back.searchParams.set('iss', this.issuer);
    return back;
  }

  private origin(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  private async handle(req: IncomingMessage): Promise<[number, unknown]> {
    const path = new URL(req.url ?? '/', this.origin()).pathname;
    if (path === `/oauth2/openid/${this.clientId}/.well-known/openid-configuration`) {
      return [200, this.metadata()];
    }
    if (path === `/oauth2/openid/${this.clientId}/public_key.jwk`) {
      return [
        200,
        {
          keys: [
            {
              ...this.key.publicKey.export({ format: 'jwk' }),
              kid: this.kid,
              alg: 'ES256',
              use: 'sig',
            },
          ],
        },
      ];
    }
    if (path === '/oauth2/token' && req.method === 'POST') return this.token(req);
    return [404, { error: 'not_found' }];
  }

  private metadata() {
    const o = this.origin();
    return {
      issuer: this.issuer,
      authorization_endpoint: `${o}/ui/oauth2`,
      token_endpoint: `${o}/oauth2/token`,
      jwks_uri: `${this.issuer}/public_key.jwk`,
      response_types_supported: ['code'],
      subject_types_supported: ['public'],
      id_token_signing_alg_values_supported: ['ES256'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['client_secret_basic'],
      authorization_response_iss_parameter_supported: true,
      scopes_supported: ['openid', 'groups'],
    };
  }

  private async token(req: IncomingMessage): Promise<[number, unknown]> {
    this.tokenCalls += 1;
    // RFC 6749 2.3.1: the ID and secret are form-encoded before base64.
    const basic = /^Basic (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
    const [id = '', secret = ''] = Buffer.from(basic, 'base64').toString('utf8').split(':');
    const sent = [decodeURIComponent(id), decodeURIComponent(secret)];
    if (sent[0] !== this.clientId || sent[1] !== this.clientSecret) {
      return [401, { error: 'invalid_client' }];
    }
    const form = new URLSearchParams(await bodyOf(req));
    const grant = this.grants.get(form.get('code') ?? '');
    this.grants.delete(form.get('code') ?? '');
    if (grant === undefined) return [400, { error: 'invalid_grant' }];
    const verifier = form.get('code_verifier') ?? '';
    const challenge = b64url(createHash('sha256').update(verifier).digest());
    if (challenge !== grant.challenge) return [400, { error: 'invalid_grant' }];
    if (form.get('redirect_uri') !== grant.redirectUri) return [400, { error: 'invalid_grant' }];
    return [
      200,
      {
        access_token: b64url(randomBytes(16)),
        token_type: 'Bearer',
        expires_in: 300,
        id_token: this.idToken(grant),
      },
    ];
  }

  private idToken(grant: Grant): string {
    const f = this.fault;
    const now = Math.floor(Date.now() / 1000);
    const claims = {
      iss: f.issuer ?? this.issuer,
      aud: f.audience ?? this.clientId,
      sub: grant.user.sub,
      nonce: f.nonce ?? grant.nonce,
      iat: now,
      exp: now + (f.expiresIn ?? 300),
      ...(grant.user.groups === undefined ? {} : { groups: grant.user.groups }),
    };
    const head = b64url(JSON.stringify({ alg: 'ES256', typ: 'JWT', kid: this.kid }));
    const body = b64url(JSON.stringify(claims));
    const key: KeyObject = f.foreignKey ? this.foreign.privateKey : this.key.privateKey;
    const sig = sign('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' });
    return `${head}.${body}.${b64url(sig)}`;
  }
}

async function bodyOf(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}
