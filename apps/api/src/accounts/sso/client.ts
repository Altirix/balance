import { createHash } from 'node:crypto';
import * as oidc from 'openid-client';
import type { SsoConfig } from './config';

/**
 * OIDC (D57): code flow with PKCE, state and nonce; `openid-client` checks the ID token. Only the
 * `openid` scope (plus `groups` when limited).
 */

const PROVIDER_TIMEOUT_SECONDS = 10;

export interface SsoChecks {
  state: string;
  nonce: string;
  codeVerifier: string;
}

interface SsoIdentity {
  identityHash: Uint8Array;
  groups: string[];
}

/** `cancelled`: the person stopped at the provider. */
export type SsoFailure = 'cancelled' | 'unavailable' | 'failed';

export class SsoError extends Error {
  constructor(readonly reason: SsoFailure) {
    super(`SSO sign-in failed: ${reason}`);
    this.name = 'SsoError';
  }
}

/** The separator is one neither can hold. */
function identityHash(issuer: string, subject: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update(`${issuer}\n${subject}`, 'utf8').digest());
}

function groupsOf(claim: unknown): string[] {
  return Array.isArray(claim) ? claim.filter((g): g is string => typeof g === 'string') : [];
}

export interface SsoClient {
  start(): Promise<{ url: string; checks: SsoChecks }>;
  finish(callbackUrl: URL, checks: SsoChecks): Promise<SsoIdentity>;
}

/** A failed discovery is tried again on the next sign-in, so no restart is needed. */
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
          // Signatures are checked against the published keys, not trusted for coming over TLS.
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

/** Compared exactly as the provider sends them (Kanidm: `name@domain`). */
export function groupsAllowed(allowed: readonly string[], groups: readonly string[]): boolean {
  return allowed.length === 0 || groups.some((g) => allowed.includes(g));
}
