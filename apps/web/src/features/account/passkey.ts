import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';

/**
 * The browser side of passkeys (D52). The server checks every answer; here the options of the
 * server go to the browser, and its answer goes back as JSON. The browser shows its own prompt,
 * and its own QR code for a passkey on a phone nearby.
 */

/** True when this browser can use passkeys at all. */
export function passkeysSupported(): boolean {
  return browserSupportsWebAuthn();
}

/** Makes a passkey from registration options. Throws when the person cancels. */
export async function makePasskey(options: Record<string, unknown>): Promise<unknown> {
  return startRegistration({
    optionsJSON: options as unknown as PublicKeyCredentialCreationOptionsJSON,
  });
}

/** Uses a passkey with sign-in options. Throws when the person cancels. */
export async function usePasskey(options: Record<string, unknown>): Promise<unknown> {
  return startAuthentication({
    optionsJSON: options as unknown as PublicKeyCredentialRequestOptionsJSON,
  });
}
