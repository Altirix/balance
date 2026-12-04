import { describe, expect, it, vi } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { GROUP_TOKEN_BYTES, GROUP_TOKEN_LENGTH } from '../../src/constants';
import {
  hashGroupToken,
  isGroupTokenFormat,
  newGroupToken,
  readBearerToken,
  tokenHashesEqual,
} from '../../src/auth/token';

vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  return { ...actual, randomBytes: vi.fn(actual.randomBytes) };
});

describe('group token', () => {
  it('has 128 bits from crypto.randomBytes, base64url without padding', () => {
    vi.mocked(randomBytes).mockClear();
    const token = newGroupToken();
    expect(randomBytes).toHaveBeenCalledWith(GROUP_TOKEN_BYTES);
    expect(GROUP_TOKEN_BYTES * 8).toBe(128);
    expect(token).toHaveLength(GROUP_TOKEN_LENGTH);
    expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(Buffer.from(token, 'base64url')).toHaveLength(16);
    expect(isGroupTokenFormat(token)).toBe(true);
    const many = new Set(Array.from({ length: 200 }, () => newGroupToken()));
    expect(many.size).toBe(200);
  });

  it('hashes with SHA-256 of the UTF-8 token', () => {
    const token = newGroupToken();
    const expected = createHash('sha256').update(token, 'utf8').digest();
    expect(Buffer.from(hashGroupToken(token)).equals(expected)).toBe(true);
    expect(hashGroupToken(token)).toHaveLength(32);
  });

  it('accepts only canonical tokens', () => {
    const token = newGroupToken();
    expect(isGroupTokenFormat(`${token}=`)).toBe(false);
    expect(isGroupTokenFormat(token.slice(1))).toBe(false);
    expect(isGroupTokenFormat(`${token.slice(0, 21)}B`)).toBe(false);
    expect(isGroupTokenFormat(`${token.slice(0, 21)}+`)).toBe(false);
  });

  it('reads only a Bearer header', () => {
    const token = newGroupToken();
    expect(readBearerToken(`Bearer ${token}`)).toBe(token);
    expect(readBearerToken(`bearer ${token}`)).toBe(token);
    expect(readBearerToken(undefined)).toBeNull();
    expect(readBearerToken(token)).toBeNull();
    expect(readBearerToken(`Basic ${token}`)).toBeNull();
    expect(readBearerToken('Bearer not-a-token')).toBeNull();
  });

  it('compares hashes by value', () => {
    const a = hashGroupToken(newGroupToken());
    expect(tokenHashesEqual(a, new Uint8Array(a))).toBe(true);
    expect(tokenHashesEqual(a, hashGroupToken(newGroupToken()))).toBe(false);
    expect(tokenHashesEqual(a, a.slice(1))).toBe(false);
  });
});
