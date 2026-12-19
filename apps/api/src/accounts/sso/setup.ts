import { createSsoClient, type SsoClient } from './client';
import { SSO_CALLBACK_PATH, type SsoConfig } from './config';

export interface SsoSetup {
  config: SsoConfig;
  client: SsoClient;
  redirectUri: string;
}

export function ssoSetup(config: SsoConfig, origin: string, client?: SsoClient): SsoSetup {
  const redirectUri = `${origin}${SSO_CALLBACK_PATH}`;
  return { config, redirectUri, client: client ?? createSsoClient(config, redirectUri) };
}
