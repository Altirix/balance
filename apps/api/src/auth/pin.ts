import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';

/**
 * Slow salted hash of a group PIN (D03), stored in `groups.pin_hash`. A PIN has few values, so a
 * fast hash would fall to a dictionary in seconds if the database leaked. scrypt from node:crypto
 * is used: it needs no new dependency and is memory hard. (The architecture doc first named
 * Argon2id; it is not available without a native module.)
 *
 * Stored form: `scrypt$<log2 N>$<r>$<p>$<salt base64url>$<hash base64url>`. The cost parameters
 * are stored with the hash, so a later release can raise them and old hashes still verify.
 */

/** log2 of the scrypt cost N. 2^15 with r = 8 uses 32 MiB and about 50 to 100 ms of one core. */
const LOG2_N = 15;
const BLOCK_SIZE = 8;
const PARALLEL = 1;
const SALT_BYTES = 16;
const KEY_BYTES = 32;
const PREFIX = 'scrypt';

/** Highest cost a stored hash may ask for, so a bad row cannot make the API allocate gigabytes. */
const MAX_LOG2_N = 20;
const MAX_BLOCK_SIZE = 16;
const MAX_PARALLEL = 4;

function derive(pin: string, salt: Buffer, log2n: number, r: number, p: number): Promise<Buffer> {
  const N = 2 ** log2n;
  // scrypt needs about 128 * N * r bytes. Allow twice that.
  const options: ScryptOptions = { N, r, p, maxmem: 256 * N * r };
  return new Promise((resolve, reject) => {
    scrypt(pin, salt, KEY_BYTES, options, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
}

/** Hashes a PIN with a new random salt. Runs on the libuv thread pool, not the event loop. */
export async function hashPin(pin: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await derive(pin, salt, LOG2_N, BLOCK_SIZE, PARALLEL);
  return [
    PREFIX,
    String(LOG2_N),
    String(BLOCK_SIZE),
    String(PARALLEL),
    salt.toString('base64url'),
    key.toString('base64url'),
  ].join('$');
}

interface ParsedHash {
  log2n: number;
  r: number;
  p: number;
  salt: Buffer;
  key: Buffer;
}

function intIn(raw: string | undefined, min: number, max: number): number | null {
  if (raw === undefined || !/^\d{1,2}$/.test(raw)) return null;
  const n = Number(raw);
  return n >= min && n <= max ? n : null;
}

function parse(stored: string): ParsedHash | null {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== PREFIX) return null;
  const log2n = intIn(parts[1], 10, MAX_LOG2_N);
  const r = intIn(parts[2], 1, MAX_BLOCK_SIZE);
  const p = intIn(parts[3], 1, MAX_PARALLEL);
  const salt = Buffer.from(parts[4] ?? '', 'base64url');
  const key = Buffer.from(parts[5] ?? '', 'base64url');
  if (log2n === null || r === null || p === null) return null;
  if (salt.length < SALT_BYTES || key.length !== KEY_BYTES) return null;
  return { log2n, r, p, salt, key };
}

/**
 * True when `pin` matches the stored hash. The derived keys are compared in constant time.
 * A stored value that is not a known hash form never matches.
 */
export async function verifyPin(pin: string, stored: string): Promise<boolean> {
  const parsed = parse(stored);
  if (parsed === null) return false;
  const key = await derive(pin, parsed.salt, parsed.log2n, parsed.r, parsed.p);
  return key.length === parsed.key.length && timingSafeEqual(key, parsed.key);
}
