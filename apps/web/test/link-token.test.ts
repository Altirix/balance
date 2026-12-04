import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  PENDING_TOKEN_KEY,
  consumeLinkToken,
  parseTokenFromHash,
  takePendingToken,
} from '../src/app/link-token';
import { BalanceDb } from '../src/db/schema';

const TOKEN = 'k3Jx9Qw2_Lm-Zt8Rb4VnYp7A';
let db: BalanceDb;
let n = 0;

beforeEach(() => {
  db = new BalanceDb(`link-token-${n++}`);
});

afterEach(async () => {
  db.close();
  await BalanceDb.delete(db.name);
  window.history.replaceState(null, '', '/');
  window.localStorage.clear();
});

describe('parseTokenFromHash', () => {
  it('reads t from the fragment', () => {
    expect(parseTokenFromHash(`#t=${TOKEN}`)).toBe(TOKEN);
  });
  it('rejects missing, short or odd tokens', () => {
    expect(parseTokenFromHash('')).toBeNull();
    expect(parseTokenFromHash('#x=1')).toBeNull();
    expect(parseTokenFromHash('#t=short')).toBeNull();
    expect(parseTokenFromHash('#t=<script>alert(1)</script>')).toBeNull();
  });
});

describe('consumeLinkToken', () => {
  it('stores the token in IndexedDB and removes the fragment from the URL', async () => {
    window.history.replaceState(null, '', `/g?x=1#t=${TOKEN}`);
    expect(window.location.hash).toBe(`#t=${TOKEN}`);

    expect(await consumeLinkToken(window, db)).toBe(true);

    expect(window.location.hash).toBe('');
    expect(window.location.href).not.toContain(TOKEN);
    expect(window.location.pathname + window.location.search).toBe('/g?x=1');
    expect((await db.meta.get(PENDING_TOKEN_KEY))?.value).toBe(TOKEN);
    expect(JSON.stringify({ ...window.localStorage })).not.toContain(TOKEN);
  });

  it('does nothing when there is no fragment', async () => {
    window.history.replaceState(null, '', '/g');
    expect(await consumeLinkToken(window, db)).toBe(false);
    expect(await db.meta.get(PENDING_TOKEN_KEY)).toBeUndefined();
  });

  it('strips a malformed token without storing it', async () => {
    window.history.replaceState(null, '', '/g#t=bad');
    expect(await consumeLinkToken(window, db)).toBe(false);
    expect(window.location.hash).toBe('');
    expect(await db.meta.get(PENDING_TOKEN_KEY)).toBeUndefined();
  });

  it('takePendingToken returns the token once', async () => {
    window.history.replaceState(null, '', `/g#t=${TOKEN}`);
    await consumeLinkToken(window, db);
    expect(await takePendingToken(db)).toBe(TOKEN);
    expect(await takePendingToken(db)).toBeUndefined();
  });
});
