import { createHash } from 'node:crypto';
import * as oidc from 'openid-client';
import type { SsoConfig } from './config';

/**
 * The OpenID Connect side of SSO sign-in (D53): authorization code flow with PKCE (S256), a state
 * and a nonce for each sign-in. `openid-client` checks the ID token signature against the
 * provider's published keys (non-repudiation checks on), and its `iss`, `aud`, `exp` and `nonce`, the `state`, and the RFC 9207 `iss`
 * parameter when the provider sends it. Only the `openid` scope is asked for: Balance needs `sub`
 * and nothing else (plus `groups` when the operator limits the groups).
 */

/** Seconds a call to the provider may take. */
const PROVIDER_TIMEOUT_SECONDS = 10;

/** The secrets of one sign-in, kept on the server between the start and the callback. */
export interface SsoChecks {
  state: string;
  nonce: string;
  codeVerifier: string;
}

/** A checked identity: SHA-256 of the issuer and `sub`, and the groups the token named. */
export interface SsoIdentity {
  identityHash: Uint8Array;
  groups: string[];
}

/** Why a callback did not give an identity. `cancelled`: the person stopped at the provider. */
export type SsoFailure = 'cancelled' | 'unavailable' | 'failed';

export class SsoError extends Error {
  constructor(readonly reason: SsoFailure) {
    super(`SSO sign-in failed: ${reason}`);
    this.name = 'SsoError';
  }
}

/** SHA-256 of an issuer and a subject, with a separator neither can hold. */
export function identityHash(issuer: string, subject: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update(`${issuer}\n${subject}`, 'utf8').digest());
}

/** The `groups` claim as a list of strings; any other shape is no groups. */
function groupsOf(claim: unknown): string[] {
  return Array.isArray(claim) ? claim.filter((g): g is string => typeof g === 'string') : [];
}

export interface SsoClient {
  /** The address of the provider's sign-in page for one sign-in, and its checks. */
  start(): Promise<{ url: string; checks: SsoChecks }>;
  /** Checks the callback address against the checks of its sign-in. Throws SsoError. */
  finish(callbackUrl: URL, checks: SsoChecks): Promise<SsoIdentity>;
}

/**
 * The client of one provider. Discovery runs on first use and is kept; a failed discovery is tried
 * again on the next sign-in, so a provider that was down at start does not need a restart.
 */
export function createSsoClient(config: SsoConfig, redirectUri: string): SsoClient {
  let discovered: Promise<oidc.Configuration> | null = null;
  const scope = config.allowedGroups.length > 0 ? 'openid groups' : 'openid';

  function configuration(): Promise<oidc.Configuration> {
    discovered ??= oidc
      .discovery(
        new URL(config.issuer),
        config.clientId,
        undefined,
        config.clientSecret === null ? oidc.None() : oidc.ClientSecretBasic(config.clientSecret),
        {
          timeout: PROVIDER_TIMEOUT_SECONDS,
          // The ID token signature is checked against the provider's published keys too, not
          // only trusted because it came over TLS from the token endpoint.
          execute: [
            oidc.enableNonRepudiationChecks,
            ...(config.allowHttp ? [oidc.allowInsecureRequests] : []),
          ],
        },
      )
      .catch((err: unknown) => {
        discovered = null;
        throw err;
      });
    return discovered;
  }

  async function reach(): Promise<oidc.Configuration> {
    try {
      return await configuration();
    } catch {
      throw new SsoError('unavailable');
    }
  }

  return {
    async start() {
      const conf = await reach();
      const checks = {
        state: oidc.randomState(),
        nonce: oidc.randomNonce(),
        codeVerifier: oidc.randomPKCECodeVerifier(),
      };
      const url = oidc.buildAuthorizationUrl(conf, {
        redirect_uri: redirectUri,
        scope,
        state: checks.state,
        nonce: checks.nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(checks.codeVerifier),
        code_challenge_method: 'S256',
      });
      return { url: url.href, checks };
    },

    async finish(callbackUrl, checks) {
      if (callbackUrl.searchParams.get('error') === 'access_denied') {
        throw new SsoError('cancelled');
      }
      const conf = await reach();
      try {
        const tokens = await oidc.authorizationCodeGrant(conf, callbackUrl, {
          pkceCodeVerifier: checks.codeVerifier,
          expectedState: checks.state,
          expectedNonce: checks.nonce,
          idTokenExpected: true,
        });
        const claims = tokens.claims();
        if (claims === undefined) throw new SsoError('failed');
        return {
          identityHash: identityHash(claims.iss, claims.sub),
          groups: groupsOf(claims['groups']),
        };
      } catch (err) {
        if (err instanceof SsoError) throw err;
        if (err instanceof oidc.AuthorizationResponseError && err.error === 'access_denied') {
          throw new SsoError('cancelled');
        }
        throw new SsoError('failed');
      }
    },
  };
}

/**
 * True when `groups` meets `allowed`: no limit, or one group in common, written exactly as the
 * provider sends it (Kanidm: `name@domain` with the `groups` scope).
 */
export function groupsAllowed(allowed: readonly string[], groups: readonly string[]): boolean {
  return allowed.length === 0 || groups.some((g) => allowed.includes(g));
}
