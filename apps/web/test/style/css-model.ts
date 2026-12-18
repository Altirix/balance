import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss, { type AtRule, type Declaration, type Rule } from 'postcss';

/**
 * A read of every stylesheet of the web app without a browser: the colour tokens of each theme
 * and every declaration with the selector and theme it applies in. The style checks in this
 * folder (`pnpm style:check`) read it. What they allow is in apps/web/style-check.config.json.
 */

export type ThemeName = 'light' | 'dark';

export interface StyleConfig {
  tokensFile: string;
  sourceRoots: string[];
  darkMedia: string;
  darkSelector: string;
  themedPrefixes: string[];
  /** Token name or glob (`*`) to why it keeps one value in both themes. */
  sameInBothThemes: Record<string, string>;
  /** Properties whose colours are an alpha mask, not a colour on screen. */
  maskProps: string[];
  /** Stylesheet to the colour literals it may write outside the tokens, and why. */
  rawColours: Record<string, { reason: string; values: string[] }>;
  textContrast: number;
  /** "<file> <selector>" to why its text may read below `textContrast`. */
  contrastExceptions: Record<string, string>;
  unstyledClasses: { known: string[] };
  /** Stylesheet to why it writes a time in a transition or animation instead of a --motion-* token. */
  rawTimes: Record<string, string>;
}

/** The entries of a config map, without its "$comment". */
export function entries<T>(map: Record<string, T>): [string, T][] {
  return Object.entries(map).filter(([key]) => !key.startsWith('$'));
}

export interface StyleDecl {
  file: string;
  line: number;
  selector: string;
  prop: string;
  value: string;
  /** The themes the rule applies in: both, unless it sits in a dark-only context. */
  themes: ThemeName[];
}

export interface StyleModel {
  config: StyleConfig;
  webRoot: string;
  tokens: Record<ThemeName, Map<string, string>>;
  /** Where each token is set, per theme, for messages. */
  tokenLines: Record<ThemeName, Map<string, number>>;
  decls: StyleDecl[];
  /** Every custom property set anywhere (tokens and properties local to a component). */
  defined: Set<string>;
  /** Script sources (ts, tsx) by path, for the var() references they make. */
  scripts: Map<string, string>;
}

const WEB_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));

function loadConfig(webRoot = WEB_ROOT): StyleConfig {
  return JSON.parse(readFileSync(join(webRoot, 'style-check.config.json'), 'utf8')) as StyleConfig;
}

function filesUnder(dir: string, test: RegExp, found: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) filesUnder(path, test, found);
    else if (test.test(entry.name)) found.push(path);
  }
  return found.sort();
}

function inDarkMedia(node: Rule, config: StyleConfig): boolean {
  for (let p = node.parent; p !== undefined && p.type !== 'root'; p = p.parent) {
    if (p.type === 'atrule' && (p as AtRule).name === 'media') {
      if ((p as AtRule).params.replace(/\s+/g, ' ').includes(config.darkMedia)) return true;
    }
  }
  return false;
}

function themesOf(rule: Rule, config: StyleConfig): ThemeName[] {
  if (inDarkMedia(rule, config)) return ['dark'];
  const dark = rule.selector.replace(/"/g, "'").includes(config.darkSelector.replace(':root', ''));
  return dark ? ['dark'] : ['light', 'dark'];
}

function isRootSelector(selector: string, config: StyleConfig): boolean {
  const s = selector.replace(/"/g, "'").replace(/\s+/g, '');
  return s === ':root' || s === config.darkSelector.replace(/\s+/g, '');
}

export function loadModel(webRoot = WEB_ROOT, config = loadConfig(webRoot)): StyleModel {
  const tokens = { light: new Map<string, string>(), dark: new Map<string, string>() };
  const tokenLines = { light: new Map<string, number>(), dark: new Map<string, number>() };
  const decls: StyleDecl[] = [];
  const defined = new Set<string>();
  const tokensPath = join(webRoot, config.tokensFile);
  const roots = config.sourceRoots.map((r) => join(webRoot, r));

  for (const path of roots.flatMap((r) => filesUnder(r, /\.css$/))) {
    const file = relative(webRoot, path);
    const root = postcss.parse(readFileSync(path, 'utf8'), { from: path });
    root.walkDecls((decl: Declaration) => {
      const rule = decl.parent;
      if (rule?.type !== 'rule') return;
      const r = rule as Rule;
      const themes = themesOf(r, config);
      const line = decl.source?.start?.line ?? 0;
      if (decl.prop.startsWith('--')) defined.add(decl.prop);
      const widthOnly = r.parent?.type === 'atrule' && !inDarkMedia(r, config);
      if (path === tokensPath && isRootSelector(r.selector, config) && !widthOnly) {
        // The plain :root block is light; dark starts from it below.
        for (const theme of themes.length === 2 ? (['light'] as const) : themes) {
          tokens[theme].set(decl.prop, decl.value.trim());
          tokenLines[theme].set(decl.prop, line);
        }
        return;
      }
      decls.push({ file, line, selector: r.selector, prop: decl.prop, value: decl.value, themes });
    });
  }
  // Dark starts from light: a token dark does not set keeps its light value.
  for (const [name, value] of tokens.light)
    if (!tokens.dark.has(name)) tokens.dark.set(name, value);

  const scripts = new Map<string, string>();
  for (const path of roots.flatMap((r) => filesUnder(r, /\.tsx?$/))) {
    scripts.set(relative(webRoot, path), readFileSync(path, 'utf8'));
  }
  return { config, webRoot, tokens, tokenLines, decls, defined, scripts };
}

/** `var(--a, fallback)` references in a value, outermost first. */
export function varRefs(value: string): { name: string; fallback?: string }[] {
  const out: { name: string; fallback?: string }[] = [];
  for (const m of value.matchAll(
    /var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*(?:\([^()]*\))?[^()]*))?\)/g,
  )) {
    out.push({ name: m[1] ?? '', fallback: m[2]?.trim() || undefined });
  }
  return out;
}

/** The value of a token in a theme, following `var(--other)`; undefined when it does not end. */
export function resolveToken(
  model: StyleModel,
  theme: ThemeName,
  name: string,
): string | undefined {
  let value = model.tokens[theme].get(name);
  for (let i = 0; i < 10 && value !== undefined; i += 1) {
    const only = /^var\(\s*(--[\w-]+)\s*\)$/.exec(value);
    if (only === null) return value;
    value = model.tokens[theme].get(only[1] ?? '');
  }
  return undefined;
}
