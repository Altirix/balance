import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';

/** One absolute URL found in a source file. */
export interface ScanFinding {
  /** File path, relative to the scan root. */
  file: string;
  /** 1-based line number. */
  line: number;
  /** The URL text as written. */
  url: string;
}

/** Marker that exempts a line from the scan. Use it with a short reason. */
export const IGNORE_MARKER = 'audit-allow-url';

const SCAN_EXTENSIONS = new Set([
  '.html',
  '.htm',
  '.css',
  '.js',
  '.mjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.svg',
  '.json',
  '.webmanifest',
]);

// Contexts: src/href/poster/action attributes, url(), fetch(), import ... from, import().
const URL_PATTERN =
  /(?:\b(?:src|href|poster|action|data)\s*=\s*|\burl\(\s*|\bfetch\(\s*|\bimport\s*\(\s*|\bfrom\s*|\bimport\s+)(["']?)((?:https?:)?\/\/[^\s"'()<>`]+)/gi;

function originOfFound(url: string): string | null {
  try {
    return new URL(url.startsWith('//') ? `https:${url}` : url).origin;
  } catch {
    return null;
  }
}

/** Scan text for absolute or protocol-relative URLs in code contexts that are not allowed. */
export function scanText(text: string, file: string, allowedOrigins: string[]): ScanFinding[] {
  const allowed = new Set(allowedOrigins);
  const findings: ScanFinding[] = [];
  text.split(/\r?\n/).forEach((lineText, i) => {
    if (lineText.includes(IGNORE_MARKER)) return;
    for (const m of lineText.matchAll(URL_PATTERN)) {
      const url = m[2];
      if (url === undefined) continue;
      const origin = originOfFound(url);
      if (origin === null) continue;
      const protoRelative = url.startsWith('//');
      const ok = protoRelative
        ? allowed.has(origin) || allowed.has(origin.replace('https:', 'http:'))
        : allowed.has(origin);
      if (!ok) findings.push({ file, line: i + 1, url });
    }
  });
  return findings;
}

async function collect(path: string, out: string[]): Promise<void> {
  let s;
  try {
    s = await stat(path);
  } catch {
    return;
  }
  if (s.isFile()) {
    out.push(path);
    return;
  }
  for (const entry of await readdir(path, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = join(path, entry.name);
    if (entry.isDirectory()) await collect(full, out);
    else if (SCAN_EXTENSIONS.has(entry.name.slice(entry.name.lastIndexOf('.')).toLowerCase())) {
      out.push(full);
    }
  }
}

/** Return the entries that exist (a trailing "/**" is ignored; directories are walked). */
export async function existingSources(root: string, globs: string[]): Promise<string[]> {
  const found: string[] = [];
  for (const g of globs) {
    const path = resolve(root, g.replace(/\/\*\*(\/\*)?$/, ''));
    try {
      await stat(path);
      found.push(path);
    } catch {
      // missing target
    }
  }
  return found;
}

/** Scan the given files or directories (relative to root) and return all findings. */
export async function staticScan(
  root: string,
  globs: string[],
  allowedOrigins: string[],
): Promise<ScanFinding[]> {
  const files: string[] = [];
  for (const path of await existingSources(root, globs)) await collect(path, files);
  const findings: ScanFinding[] = [];
  for (const file of files.sort()) {
    const text = await readFile(file, 'utf8');
    findings.push(...scanText(text, relative(root, file), allowedOrigins));
  }
  return findings;
}
