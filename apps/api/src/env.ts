/** Readers add to `issues` and never throw, so one start lists every problem. */

export type Env = Record<string, string | undefined>;
/** Trimmed; an empty value reads as unset. */
export type Get = (key: string) => string | undefined;

/** Placeholder passwords of config/*.env.example (F10). */
export const PLACEHOLDER_PASSWORD_PREFIX = 'change-me';

export function envReader(env: Env): Get {
  return (key) => {
    const v = env[key]?.trim();
    return v === undefined || v === '' ? undefined : v;
  };
}

export function parseInteger(raw: string, min: number, max: number): number | undefined {
  if (!/^\d+$/.test(raw)) return undefined;
  const n = Number(raw);
  return n >= min && n <= max ? n : undefined;
}

export function readInt(
  get: Get,
  issues: string[],
  key: string,
  fallback: number,
  min: number,
  max: number,
): number | undefined {
  const n = parseInteger(get(key) ?? String(fallback), min, max);
  if (n === undefined) issues.push(`${key} must be an integer from ${min} to ${max}`);
  return n;
}

export function readSwitch(
  get: Get,
  issues: string[],
  key: string,
  fallback: 'true' | 'false',
): boolean {
  const raw = (get(key) ?? fallback).toLowerCase();
  if (raw !== 'true' && raw !== 'false') issues.push(`${key} must be true or false`);
  return raw === 'true';
}

export function readChoice<T extends string>(
  get: Get,
  issues: string[],
  key: string,
  choices: readonly T[],
  fallback: string,
  lower = true,
): T | undefined {
  const raw = get(key) ?? fallback;
  const value = lower ? raw.toLowerCase() : raw;
  const found = choices.find((c) => c === value);
  if (found === undefined) issues.push(`${key} must be one of: ${choices.join(', ')}`);
  return found;
}

export function hasProtocol(raw: string, protocols: readonly string[]): boolean {
  try {
    return protocols.includes(new URL(raw).protocol);
  } catch {
    return false;
  }
}

/** No user, password, query or fragment: no secret in the URL, nothing that changes the call. */
export function isPlainUrl(raw: string, allowHttp: boolean): boolean {
  try {
    const u = new URL(raw);
    const scheme = u.protocol === 'https:' || (allowHttp && u.protocol === 'http:');
    return scheme && u.username === '' && u.password === '' && u.search === '' && u.hash === '';
  } catch {
    return false;
  }
}

export function isLoopbackHost(host: string): boolean {
  const h = host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '::1' || /^127\.\d+\.\d+\.\d+$/.test(h);
}

export function readDatabaseUrl(get: Get, issues: string[]): string | undefined {
  const databaseUrl = get('DATABASE_URL');
  if (databaseUrl === undefined) issues.push('DATABASE_URL is required');
  else if (!hasProtocol(databaseUrl, ['postgres:', 'postgresql:'])) {
    issues.push('DATABASE_URL must be a postgres:// or postgresql:// URL');
  }
  return databaseUrl;
}

export function urlPassword(raw: string): string | null {
  try {
    const p = new URL(raw).password;
    return p === '' ? null : decodeURIComponent(p);
  } catch {
    return null;
  }
}

/** No problem text holds a value. */
export function checkPlaceholders(
  issues: string[],
  secrets: readonly (readonly [string, string | null | undefined])[],
  envKey: string,
): void {
  for (const [name, value] of secrets) {
    if (value?.toLowerCase().startsWith(PLACEHOLDER_PASSWORD_PREFIX) === true) {
      issues.push(
        `${name} still holds a placeholder password from the example file. Set a real one ` +
          `(for example: openssl rand -base64 24), or set ${envKey}=development for local work`,
      );
    }
  }
}
