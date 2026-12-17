import { createSsoClient, type SsoClient } from './client';
import { SSO_CALLBACK_PATH, type SsoConfig } from './config';

/** SSO sign-in as the account routes use it (D53): the settings and the provider client. */
export interface SsoSetup {
  config: SsoConfig;
  client: SsoClient;
  /** The redirect URI registered at the provider. */
  redirectUri: string;
}

/** The setup of a server at `origin` (`PASSKEY_ORIGIN`). */
export function ssoSetup(config: SsoConfig, origin: string, client?: SsoClient): SsoSetup {
  const redirectUri = `${origin}${SSO_CALLBACK_PATH}`;
  return { config, redirectUri, client: client ?? createSsoClient(config, redirectUri) };
}
