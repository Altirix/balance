import { readFile, readdir, stat } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';

/** One allowed start of an http:// or https:// text. */
export interface AllowedPrefix {
  prefix: string;
  /**
   * When set, the prefix is allowed only in these files (relative to the repository root). A `*`
   * stands for any characters but a slash: the content hash of a built file
   * (`apps/web/dist/assets/pdfjs-*.js`).
   */
  onlyIn?: string[];
  /** When true, the text must be the prefix and nothing more (a bare scheme in a message). */
  exact?: boolean;
  reason: string;
}

/** The parts of tools/ci/privacy-guards.config.json that the checks use. */
export interface PrivacyConfig {
  denyDependencies: Record<string, string[]>;
  originScan: {
    paths: string[];
    extensions: string[];
    allowedPrefixes: AllowedPrefix[];
    paymentConfigFile: string;
    paymentHosts: string[];
  };
  /** Built output of the web app. Optional so an older config still loads. */
  builtOutputScan?: {
    path: string;
    extensions: string[];
    allowedPrefixes: AllowedPrefix[];
  };
  /**
   * The server code (API and worker): every outbound host it may name. Optional so an older
   * config still loads. A test requires it in the repository config.
   */
  serverOutboundScan?: {
    paths: string[];
    extensions: string[];
    allowedPrefixes: AllowedPrefix[];
  };
  cspFile: string;
  cspAllowedSources: string[];
  forbiddenFieldWords: { words: string[] };
}

/** One dependency that is on the deny-list. */
export interface DeniedDependency {
  /** Path of the package.json, relative to the scan root. */
  file: string;
  name: string;
  /** The deny-list group: analytics, ads, tracking, or errorReporting. */
  group: string;
}

/** One http:// or https:// text that is not allowed. */
export interface OriginFinding {
  file: string;
  line: number;
  url: string;
}

const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
];

/**
 * True when `name` is the denied name, or starts with a denied scope (ends in "/") or name
 * prefix (ends in "-").
 */
export function matchesDeniedName(name: string, denied: string): boolean {
  if (denied.endsWith('/') || denied.endsWith('-')) return name.startsWith(denied);
  return name === denied;
}

/** The deny-list groups that name a dependency, by its key or its pnpm alias target. */
function deniedGroups(name: string, value: unknown, deny: Record<string, string[]>): string[] {
  // pnpm aliases such as "npm:@sentry/browser@8" hide the real name in the value.
  const real = typeof value === 'string' && value.startsWith('npm:') ? aliasName(value) : name;
  return Object.entries(deny)
    .filter(([group, names]) => !group.startsWith('_') && Array.isArray(names))
    .filter(([, names]) =>
      names.some((d) => matchesDeniedName(name, d) || matchesDeniedName(real, d)),
    )
    .map(([group]) => group);
}

/** Dependencies of one manifest that the deny-list names. */
export function deniedDependencies(
  manifest: unknown,
  file: string,
  deny: Record<string, string[]>,
): DeniedDependency[] {
  const found: DeniedDependency[] = [];
  if (typeof manifest !== 'object' || manifest === null) return found;
  const record = manifest as Record<string, unknown>;
  for (const field of DEPENDENCY_FIELDS) {
    const deps = record[field];
    if (typeof deps !== 'object' || deps === null) continue;
    for (const [name, value] of Object.entries(deps)) {
      for (const group of deniedGroups(name, value, deny)) found.push({ file, name, group });
    }
  }
  return found;
}

function aliasName(value: string): string {
  const spec = value.slice('npm:'.length);
  const at = spec.lastIndexOf('@');
  return at > 0 ? spec.slice(0, at) : spec;
}

/** Paths of every workspace package.json (root, packages, apps, tools, tests). */
export async function workspaceManifests(root: string): Promise<string[]> {
  const files = [join(root, 'package.json')];
  for (const group of ['packages', 'apps', 'tools', 'tests']) {
    let entries;
    try {
      entries = await readdir(join(root, group), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const file = join(root, group, entry.name, 'package.json');
      try {
        await stat(file);
        files.push(file);
      } catch {
        // no manifest in this folder
      }
    }
  }
  return files;
}

/** Denied dependencies in every workspace manifest under `root`. */
export async function scanManifests(
  root: string,
  deny: Record<string, string[]>,
): Promise<DeniedDependency[]> {
  const found: DeniedDependency[] = [];
  for (const file of await workspaceManifests(root)) {
    const json: unknown = JSON.parse(await readFile(file, 'utf8'));
    found.push(...deniedDependencies(json, relative(root, file), deny));
  }
  return found;
}

/*
 * What counts as an address: http(s):// and ws(s):// texts, a protocol relative `//host.tld`
 * right after a quote, bracket, or equals sign (so a `//` comment or a regex is not read as one),
 * and a scheme in a string that is joined to a host later (`'https:' + host`).
 */
const SCHEME_URL = /(?:https?|wss?):\/\/[^\s'"`)<>\\]*/g;
const RELATIVE_URL = /(?<=['"`(=,])\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+[^\s'"`)<>\\]*/gi;
const JOINED_SCHEME = /['"`](?:https?|wss?):['"`]\s*\+/g;

/** Every http(s)://, ws(s)://, `//host`, or joined scheme text in `text` that no allowed prefix covers. */
/** True when `file` is `pattern`, where a `*` in the pattern is any run of characters but `/`. */
export function fileMatches(pattern: string, file: string): boolean {
  if (!pattern.includes('*')) return pattern === file;
  const parts = pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${parts.join('[^/]*')}$`).test(file);
}

export function scanOrigins(text: string, file: string, allowed: AllowedPrefix[]): OriginFinding[] {
  const findings: OriginFinding[] = [];
  const prefixes = allowed.filter(
    (a) => a.onlyIn === undefined || a.onlyIn.some((pattern) => fileMatches(pattern, file)),
  );
  text.split(/\r?\n/).forEach((lineText, i) => {
    for (const pattern of [SCHEME_URL, RELATIVE_URL, JOINED_SCHEME]) {
      for (const m of lineText.matchAll(pattern)) {
        const url = m[0];
        if (
          !prefixes.some((a) => (a.exact === true ? url === a.prefix : url.startsWith(a.prefix)))
        ) {
          findings.push({ file, line: i + 1, url });
        }
      }
    }
  });
  return findings;
}

async function collectFiles(path: string, extensions: string[], out: string[]): Promise<void> {
  let s;
  try {
    s = await stat(path);
  } catch {
    return;
  }
  const ext = (name: string): string => {
    const dot = name.lastIndexOf('.');
    return dot <= 0 ? '' : name.slice(dot).toLowerCase();
  };
  if (s.isFile()) {
    out.push(path);
    return;
  }
  for (const entry of await readdir(path, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = join(path, entry.name);
    if (entry.isDirectory()) await collectFiles(full, extensions, out);
    else if (extensions.includes(ext(entry.name))) out.push(full);
  }
}

/**
 * Scans the configured paths of the repository for origins that are not allowed. Used for the web
 * source (`originScan`) and the server source (`serverOutboundScan`).
 */
export async function scanRepositoryOrigins(
  root: string,
  config: Pick<PrivacyConfig['originScan'], 'paths' | 'extensions' | 'allowedPrefixes'>,
): Promise<{ findings: OriginFinding[]; filesScanned: number }> {
  const files: string[] = [];
  for (const p of config.paths) await collectFiles(resolve(root, p), config.extensions, files);
  const findings: OriginFinding[] = [];
  for (const file of files.sort()) {
    const text = await readFile(file, 'utf8');
    findings.push(...scanOrigins(text, relative(root, file), config.allowedPrefixes));
  }
  return { findings, filesScanned: files.length };
}

/**
 * Scans the built web app (with the `ocr/` reader files) for addresses that are not allowed.
 * `scanned` is false when the folder does not exist (no build yet), so a test can skip.
 */
export async function scanBuiltOutput(
  root: string,
  config: NonNullable<PrivacyConfig['builtOutputScan']>,
): Promise<{ findings: OriginFinding[]; filesScanned: number; scanned: boolean }> {
  const base = resolve(root, config.path);
  try {
    await stat(base);
  } catch {
    return { findings: [], filesScanned: 0, scanned: false };
  }
  const files: string[] = [];
  await collectFiles(base, config.extensions, files);
  const findings: OriginFinding[] = [];
  for (const file of files.sort()) {
    const text = await readFile(file, 'utf8');
    findings.push(...scanOrigins(text, relative(root, file), config.allowedPrefixes));
  }
  return { findings, filesScanned: files.length, scanned: true };
}

/**
 * Package names in the text of a pnpm lockfile (v9): the keys of `packages:` and `snapshots:`,
 * and the names under `importers:` (the resolved name of an alias is in `packages:`). Versions
 * and peer suffixes are cut off.
 */
export function lockfilePackageNames(lockfileText: string): string[] {
  const names = new Set<string>();
  let section = '';
  for (const line of lockfileText.split(/\r?\n/)) {
    const top = /^([a-z]+):/.exec(line);
    if (top !== null) {
      section = top[1] ?? '';
      continue;
    }
    if (section === 'packages' || section === 'snapshots') {
      const key = /^ {2}'?(@?[^@'\s:()]+(?:\/[^@'\s:()]+)?)@/.exec(line);
      if (key !== null && key[1] !== undefined) names.add(key[1]);
    } else if (section === 'importers') {
      const dep = /^ {6}'?(@?[^'\s:]+)'?:\s*$/.exec(line);
      if (dep !== null && dep[1] !== undefined) names.add(dep[1]);
    }
  }
  return [...names].sort();
}

/** Denied package names anywhere in the lockfile, direct or not. */
export function deniedLockfilePackages(
  lockfileText: string,
  deny: Record<string, string[]>,
): { name: string; group: string }[] {
  const found: { name: string; group: string }[] = [];
  for (const name of lockfilePackageNames(lockfileText)) {
    for (const [group, denied] of Object.entries(deny)) {
      if (group.startsWith('_') || !Array.isArray(denied)) continue;
      if (denied.some((d) => matchesDeniedName(name, d))) found.push({ name, group });
    }
  }
  return found;
}

/** Hosts written as `host: 'name'` in the payment provider table. */
export function paymentHostsIn(configText: string): string[] {
  return [...configText.matchAll(/\bhost:\s*'([^']+)'/g)].map((m) => m[1] ?? '');
}

/** Sources in the Content-Security-Policy value that are not in the allowed list. */
export function disallowedCspSources(cspFileText: string, allowed: string[]): string[] {
  const m = /Content-Security-Policy\s+"([^"]*)"/.exec(cspFileText);
  if (m === null) return ['(no Content-Security-Policy found)'];
  const bad: string[] = [];
  for (const directive of (m[1] ?? '').split(';')) {
    const [name, ...sources] = directive.trim().split(/\s+/);
    if (name === undefined || name === '') continue;
    for (const source of sources) {
      if (!allowed.includes(source)) bad.push(`${name} ${source}`);
    }
  }
  return bad;
}

/** Words of a field name, split at underscores, hyphens, dots, and capital letters. */
export function fieldWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_.-]+/)
    .map((w) => w.toLowerCase())
    .filter((w) => w !== '');
}
