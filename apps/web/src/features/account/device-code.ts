import {
  DEVICE_CODE_WAITING,
  DEVICE_MATCH_CODE_LENGTH,
  DeviceCode,
  PAIR_CODE_TTL_SECONDS,
  RECOVERY_CODE_ALPHABET,
  type AccountResponse,
} from '@balance/schema';
import { PUBLIC_ORIGIN } from '../../config';
import { claimDeviceCodeCall, startDeviceCodeCall } from '../../api/accounts';
import { newGroupToken } from '../../group/token';
import { keepSession } from './session';

/**
 * The other way to add a device (D52): this new device shows a code and waits; a signed-in device
 * scans it or pastes its link, checks the match code, and approves. The code is 128 random bits
 * and works once, for 5 minutes. The secret never leaves this device until it collects its
 * session, so a code seen over a shoulder signs nobody in.
 */

/** Seconds between two checks of a waiting code. */
const DEVICE_CODE_POLL_SECONDS = 3;

/** The link in the QR code: `<origin>/account#approve=<code>`. */
export function buildApproveLink(
  code: string,
  origin: string = PUBLIC_ORIGIN || window.location.origin,
): string {
  return `${origin}/account#${new URLSearchParams({ approve: code }).toString()}`;
}

/** The device code in a pasted or scanned link, or a bare code. Null when there is none. */
export function parseApproveLink(text: string): string | null {
  const trimmed = text.trim();
  const bare = DeviceCode.safeParse(trimmed);
  if (bare.success) return bare.data;
  const at = trimmed.indexOf('#');
  if (at < 0) return null;
  const code = DeviceCode.safeParse(new URLSearchParams(trimmed.slice(at + 1)).get('approve'));
  return code.success ? code.data : null;
}

/**
 * The match code of a device code: 4 symbols from its SHA-256, shown on both screens so a person
 * can check by eye that they approve the device in their hand. Never sent, never a credential.
 */
export async function matchCode(code: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code)),
  );
  return Array.from(
    digest.slice(0, DEVICE_MATCH_CODE_LENGTH),
    (b) => RECOVERY_CODE_ALPHABET[b & 31],
  ).join('');
}

/** A short name for this device from its user agent, such as "Firefox on Linux". */
export function deviceLabel(userAgent: string = navigator.userAgent): string {
  const browsers: [RegExp, string][] = [
    [/Edg\//, 'Edge'],
    [/Firefox\//, 'Firefox'],
    [/Chrome\//, 'Chrome'],
    [/Safari\//, 'Safari'],
  ];
  const systems: [RegExp, string][] = [
    [/iPhone|iPad/, 'iOS'],
    [/Android/, 'Android'],
    [/Windows/, 'Windows'],
    [/Mac OS X|Macintosh/, 'macOS'],
    [/CrOS/, 'ChromeOS'],
    [/Linux/, 'Linux'],
  ];
  const browser = browsers.find(([re]) => re.test(userAgent))?.[1] ?? 'A browser';
  const system = systems.find(([re]) => re.test(userAgent))?.[1];
  return system === undefined ? browser : `${browser} on ${system}`;
}

/** A code this device offers, with the secret it keeps. */
export interface OfferedCode {
  code: string;
  secret: string;
  /** When the code runs out (ms since epoch). */
  until: number;
}

/** Offers a new device code for 5 minutes. */
export async function offerDeviceCode(now: () => number = Date.now): Promise<OfferedCode> {
  const code = newGroupToken();
  const secret = newGroupToken();
  await startDeviceCodeCall({ code, secret, label: deviceLabel() });
  return { code, secret, until: now() + PAIR_CODE_TTL_SECONDS * 1000 };
}

/**
 * Asks until a signed-in device approves the code, then keeps the session. Null when the code ran
 * out or the wait was stopped. Throws when the server refuses the code.
 */
export async function waitForApproval(
  offered: OfferedCode,
  options: {
    signal: AbortSignal;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
  },
): Promise<AccountResponse | null> {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  while (!options.signal.aborted && now() < offered.until) {
    const session = newGroupToken();
    const answer = await claimDeviceCodeCall({
      code: offered.code,
      secret: offered.secret,
      session,
    });
    if (answer !== DEVICE_CODE_WAITING) {
      await keepSession(session);
      return answer;
    }
    await sleep(DEVICE_CODE_POLL_SECONDS * 1000);
  }
  return null;
}
