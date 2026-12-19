import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { isGroupTokenFormat } from '@balance/schema';
import { AUTH_SCHEME, GROUP_TOKEN_BYTES } from '../constants';

/** The one definition is `GroupToken` in packages/schema. */
export { isGroupTokenFormat };

/** 128 CSPRNG bits (D01); clients make their own, the server only in tests and tools. */
export function newGroupToken(): string {
  return randomBytes(GROUP_TOKEN_BYTES).toString('base64url');
}

/** SHA-256 (D01): 128 random bits need no pepper; a plain hash allows a unique-index lookup. */
export function hashGroupToken(token: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update(token, 'utf8').digest());
}

export function readBearerToken(header: string | undefined): string | null {
  if (header === undefined) return null;
  const space = header.indexOf(' ');
  if (space < 0) return null;
  if (header.slice(0, space).toLowerCase() !== AUTH_SCHEME.toLowerCase()) return null;
  const token = header.slice(space + 1).trim();
  return isGroupTokenFormat(token) ? token : null;
}

/** `X-Pin-Grant`, `X-Account-Session`: null when missing or malformed. */
export function hashHeaderSecret(header: string | undefined): Uint8Array | null {
  const value = header?.trim();
  return value !== undefined && isGroupTokenFormat(value) ? hashGroupToken(value) : null;
}

export function tokenHashesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}
