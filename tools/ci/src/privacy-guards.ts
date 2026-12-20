import { glob, readFile, readdir, stat } from 'node:fs/promises';
import { extname, join, relative, resolve, sep } from 'node:path';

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

/** Files to read for addresses, and the addresses they may hold. */
export interface OriginScan {
  paths: string[];
  extensions: string[];
  allowedPrefixes: AllowedPrefix[];
}

/** tools/ci/privacy-guards.config.json, read by test/privacy-guards.test.ts. */
export interface PrivacyConfig {
  denyDependencies: Record<string, string[]>;
  originScan: OriginScan & { paymentConfigFile: string; paymentHosts: string[] };
  /** The built web app: one folder, skipped when there is no build. */
  builtOutputScan: Omit<OriginScan, 'paths'> & { path: string };
  /** The server code (API and worker): every outbound host it may name. */
  serverOutboundScan: OriginScan;
  cspFile: string;
  cspAllowedSources: string[];
  forbiddenFieldWords: { words: string[] };
}

export interface DeniedDependency {
  /** Path of the package.json, relative to the scan root. */
  file: string;
  name: string;
  group: string;
}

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

/** A denied name ending in "/" is a scope, one ending in "-" a name prefix. */
export const matchesDeniedName = (name: string, denied: string) =>
  denied.endsWith('/') || denied.endsWith('-') ? name.startsWith(denied) : name === denied;

const deniedGroups = (names: string[], deny: Record<string, string[]>) =>
  Object.entries(deny)
    .filter(([group, denied]) => !group.startsWith('_') && Array.isArray(denied))
    .filter(([, denied]) => denied.some((d) => names.some((name) => matchesDeniedName(name, d))))
    .map(([group]) => group);

/** Dependencies of one manifest that the deny-list names. */
export function deniedDependencies(
  manifest: unknown,
  file: string,
  deny: Record<string, string[]>,
): DeniedDependency[] {
  return DEPENDENCY_FIELDS.flatMap((field) => {
    const deps: unknown =
      typeof manifest === 'object' ? Reflect.get(Object(manifest), field) : null;
    if (typeof deps !== 'object' || deps === null) return [];
    return Object.entries(deps).flatMap(([name, value]) => {
      // pnpm aliases such as "npm:@sentry/browser@8" hide the real name in the value.
      const real = typeof value === 'string' && value.startsWith('npm:') ? aliasName(value) : name;
      return deniedGroups([name, real], deny).map((group) => ({ file, name, group }));
    });
  });
}

function aliasName(value: string): string {
  const spec = value.slice('npm:'.length);
  const at = spec.lastIndexOf('@');
  return at > 0 ? spec.slice(0, at) : spec;
}

/** Paths of every workspace package.json (root, packages, apps, tools, tests). */
export async function workspaceManifests(root: string): Promise<string[]> {
  const found: string[] = [];
  for await (const file of glob('{packages,apps,tools,tests}/*/package.json', { cwd: root }))
    found.push(file);
  return ['package.json', ...found.sort()].map((file) => join(root, file));
}

/** Denied dependencies in every workspace manifest under `root`. */
export async function scanManifests(
  root: string,
  deny: Record<string, string[]>,
): Promise<DeniedDependency[]> {
  const files = await workspaceManifests(root);
  const texts = await Promise.all(files.map((file) => readFile(file, 'utf8')));
  return files.flatMap((file, i) =>
    deniedDependencies(JSON.parse(texts[i] ?? ''), relative(root, file), deny),
  );
}

/*
 * What counts as an address: http(s):// and ws(s):// texts, a protocol relative `//host.tld`
 * right after a quote, bracket, or equals sign (so a `//` comment or a regex is not read as one),
 * and a scheme in a string that is joined to a host later (`'https:' + host`).
 */
const SCHEME_URL = /(?:https?|wss?):\/\/[^\s'"`)<>\\]*/g;
const RELATIVE_URL = /(?<=['"`(=,])\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+[^\s'"`)<>\\]*/gi;
const JOINED_SCHEME = /['"`](?:https?|wss?):['"`]\s*\+/g;

/** True when `file` is `pattern`, where a `*` in the pattern is any run of characters but `/`. */
export function fileMatches(pattern: string, file: string): boolean {
  if (!pattern.includes('*')) return pattern === file;
  const parts = pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${parts.join('[^/]*')}$`).test(file);
}

/** Every address in `text` that no allowed prefix covers. */
export function scanOrigins(text: string, file: string, allowed: AllowedPrefix[]): OriginFinding[] {
  const prefixes = allowed.filter(
    (a) => a.onlyIn === undefined || a.onlyIn.some((pattern) => fileMatches(pattern, file)),
  );
  const isAllowed = (url: string) =>
    prefixes.some((a) => (a.exact === true ? url === a.prefix : url.startsWith(a.prefix)));
  return text.split(/\r?\n/).flatMap((lineText, i) =>
    [SCHEME_URL, RELATIVE_URL, JOINED_SCHEME]
      .flatMap((pattern) => [...lineText.matchAll(pattern)].map((m) => m[0]))
      .filter((url) => !isAllowed(url))
      .map((url) => ({ file, line: i + 1, url })),
  );
}

/** The files under `path` (or `path` itself) with one of the extensions, sorted. */
async function filesIn(path: string, extensions: string[]): Promise<string[]> {
  const info = await stat(path).catch(() => null);
  if (info === null) return [];
  if (info.isFile()) return [path];
  const entries = await readdir(path, { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && extensions.includes(extname(e.name).toLowerCase()))
    .map((e) => join(e.parentPath, e.name))
    .filter((file) => !file.split(sep).includes('node_modules'));
}

/** Scans files of the repository for addresses that no allowed prefix covers. */
export async function scanRepositoryOrigins(
  root: string,
  config: OriginScan,
): Promise<{ findings: OriginFinding[]; filesScanned: number }> {
  const found = await Promise.all(
    config.paths.map((p) => filesIn(resolve(root, p), config.extensions)),
  );
  const files = found.flat().sort();
  const texts = await Promise.all(files.map((file) => readFile(file, 'utf8')));
  const findings = files.flatMap((file, i) =>
    scanOrigins(texts[i] ?? '', relative(root, file), config.allowedPrefixes),
  );
  return { findings, filesScanned: files.length };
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
      if (key?.[1] !== undefined) names.add(key[1]);
    } else if (section === 'importers') {
      const dep = /^ {6}'?(@?[^'\s:]+)'?:\s*$/.exec(line);
      if (dep?.[1] !== undefined) names.add(dep[1]);
    }
  }
  return [...names].sort();
}

/** Denied package names anywhere in the lockfile, direct or not. */
export function deniedLockfilePackages(
  lockfileText: string,
  deny: Record<string, string[]>,
): { name: string; group: string }[] {
  return lockfilePackageNames(lockfileText).flatMap((name) =>
    deniedGroups([name], deny).map((group) => ({ name, group })),
  );
}

/** Hosts written as `host: 'name'` in the payment provider table. */
export function paymentHostsIn(configText: string): string[] {
  return [...configText.matchAll(/\bhost:\s*'([^']+)'/g)].map((m) => m[1] ?? '');
}

/** Sources in the Content-Security-Policy value that are not in the allowed list. */
export function disallowedCspSources(cspFileText: string, allowed: string[]): string[] {
  const m = /Content-Security-Policy\s+"([^"]*)"/.exec(cspFileText);
  if (m === null) return ['(no Content-Security-Policy found)'];
  return (m[1] ?? '').split(';').flatMap((directive) => {
    const [name = '', ...sources] = directive.trim().split(/\s+/);
    return name === ''
      ? []
      : sources.filter((s) => !allowed.includes(s)).map((s) => `${name} ${s}`);
  });
}

/** Words of a field name, split at underscores, hyphens, dots, and capital letters. */
export function fieldWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_.-]+/)
    .map((w) => w.toLowerCase())
    .filter((w) => w !== '');
}
