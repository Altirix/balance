import { readFileSync } from 'node:fs';

/**
 * Reads the response headers from a Caddy snippet such as config/security-headers.caddy.
 * Handles `Name "value"` lines inside the `header { }` block. `-Name` lines (remove a header)
 * are returned in `removed`. The file stays the single source: the harness never copies values.
 */
export function readCaddyHeaders(file: string): {
  set: Record<string, string>;
  removed: string[];
} {
  const set: Record<string, string> = {};
  const removed: string[] = [];
  let inside = false;
  for (const raw of readFileSync(file, 'utf8').split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    if (/^header\s*\{$/.test(line)) {
      inside = true;
      continue;
    }
    if (line === '}') {
      inside = false;
      continue;
    }
    if (!inside) continue;
    const drop = /^-([A-Za-z-]+)$/.exec(line);
    if (drop?.[1] !== undefined) {
      removed.push(drop[1]);
      continue;
    }
    const pair = /^([A-Za-z-]+)\s+"(.*)"$/.exec(line);
    if (pair?.[1] === undefined || pair[2] === undefined) {
      throw new Error(`Cannot read header line: ${line}`);
    }
    set[pair[1]] = pair[2];
  }
  if (Object.keys(set).length === 0) throw new Error('No headers found in the Caddy file');
  return { set, removed };
}
