// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { colourLiterals, contrast, over, parseColour } from './colour.ts';
import {
  entries,
  loadModel,
  resolveToken,
  varRefs,
  type StyleDecl,
  type ThemeName,
} from './css-model.ts';
import { tailwindUtilities } from './tailwind.ts';

/**
 * How the stylesheets and components use the tokens, checked without a browser: every var()
 * names a property that exists, colours come from tokens, text set on a background in one rule
 * reads in both themes, and every class a component writes is styled, by a stylesheet or as a
 * Tailwind utility of the token theme (styles/tailwind.css). Allowed exceptions:
 * apps/web/style-check.config.json.
 */

const model = loadModel();
const { config } = model;
const known = (name: string) => model.defined.has(name) || model.tokens.light.has(name);

describe('var() references', () => {
  it('name a custom property that some stylesheet sets', () => {
    const missing: string[] = [];
    for (const d of model.decls) {
      for (const ref of varRefs(d.value)) {
        if (!known(ref.name)) missing.push(`${d.file}:${d.line} ${d.selector} → ${ref.name}`);
      }
    }
    for (const [file, source] of model.scripts) {
      for (const m of source.matchAll(/var\(\s*(--[\w-]+)/g)) {
        const name = m[1] ?? '';
        if (!known(name)) missing.push(`${file} → ${name}`);
      }
    }
    expect(missing, 'a typo, or a token that was renamed or removed').toEqual([]);
  });

  it('use fallbacks equal to the token they stand in for', () => {
    const wrong: string[] = [];
    for (const d of model.decls) {
      for (const ref of varRefs(d.value)) {
        if (ref.fallback === undefined || parseColour(ref.fallback) === undefined) continue;
        const want = d.themes.map((t) => resolveToken(model, t, ref.name)?.toLowerCase());
        if (!want.includes(ref.fallback.toLowerCase())) {
          wrong.push(
            `${d.file}:${d.line} ${ref.name}, ${ref.fallback} (token: ${want.join(' / ')})`,
          );
        }
      }
    }
    expect(wrong, 'copy the token value into the fallback').toEqual([]);
  });
});

describe('colours outside the tokens', () => {
  const allowed = new Map(
    entries(config.rawColours).map(([file, e]) => [
      file,
      new Set(e.values.map((v) => v.toLowerCase())),
    ]),
  );
  const found = new Map<string, Set<string>>();
  for (const d of model.decls) {
    if (d.file === config.tokensFile || config.maskProps.includes(d.prop)) continue;
    for (const colour of colourLiterals(d.value)) {
      const set = found.get(d.file) ?? new Set<string>();
      set.add(colour);
      found.set(d.file, set);
    }
  }

  it('appear only where style-check.config.json allows them', () => {
    const stray: string[] = [];
    for (const d of model.decls) {
      if (d.file === config.tokensFile || config.maskProps.includes(d.prop)) continue;
      for (const colour of colourLiterals(d.value)) {
        if (!allowed.get(d.file)?.has(colour))
          stray.push(`${d.file}:${d.line} ${d.prop}: ${colour}`);
      }
    }
    expect(stray, 'use a token (both themes), or list it under rawColours with a reason').toEqual(
      [],
    );
  });

  it('lists no stale rawColours entry', () => {
    const stale = [...allowed].flatMap(([file, values]) =>
      [...values].filter((v) => !found.get(file)?.has(v)).map((v) => `${file}: ${v}`),
    );
    expect(stale, 'remove these from rawColours').toEqual([]);
  });
});

/** The single token a value names (`var(--x)` or `var(--x, fallback)`), else undefined. */
function soleToken(value: string): string | undefined {
  return /^var\(\s*(--[\w-]+)\s*(?:,[^()]*)?\)$/.exec(value.trim())?.[1];
}

interface Pair {
  key: string;
  selector: string;
  fg: string;
  bg: string;
  themes: ThemeName[];
  where: string;
}

/** Rules that set both a text colour and a background, each to one token. */
function textPairs(decls: StyleDecl[]): Pair[] {
  const rules = new Map<string, StyleDecl[]>();
  for (const d of decls) {
    const key = `${d.file} ${d.selector.replace(/\s+/g, ' ')}|${d.themes.join()}`;
    rules.set(key, [...(rules.get(key) ?? []), d]);
  }
  const pairs: Pair[] = [];
  for (const [key, ds] of rules) {
    const fg = ds.findLast((d) => d.prop === 'color');
    const bg = ds.findLast((d) => d.prop === 'background' || d.prop === 'background-color');
    const f = fg && soleToken(fg.value);
    const b = bg && soleToken(bg.value);
    if (f === undefined || b === undefined || fg === undefined) continue;
    pairs.push({
      key: key.split('|')[0] ?? key,
      selector: fg.selector,
      fg: f,
      bg: b,
      themes: fg.themes,
      where: `${fg.file}:${fg.line}`,
    });
  }
  return pairs;
}

describe('text on its own background', () => {
  const pairs = textPairs(model.decls);

  it('finds the rules that set both', () => {
    expect(pairs.length).toBeGreaterThan(50);
  });

  it.each<ThemeName>(['light', 'dark'])(`reads at the contrast bar in %s`, (theme) => {
    const low: string[] = [];
    for (const p of pairs) {
      if (!p.themes.includes(theme) || config.contrastExceptions[p.key] !== undefined) continue;
      const fg = parseColour(resolveToken(model, theme, p.fg) ?? '');
      const bg = parseColour(resolveToken(model, theme, p.bg) ?? '');
      if (fg === undefined || bg === undefined || bg.a < 1) continue;
      const ratio = contrast(over(fg, bg), bg);
      if (ratio < config.textContrast) {
        low.push(`${p.where} ${p.selector}: ${p.fg} on ${p.bg} = ${ratio.toFixed(2)}:1`);
      }
    }
    expect(
      low,
      `text needs ${config.textContrast}:1; change a token, or list the rule under contrastExceptions`,
    ).toEqual([]);
  });

  it('lists no stale contrastExceptions entry', () => {
    const keys = new Set(pairs.map((p) => p.key));
    expect(
      entries(config.contrastExceptions)
        .map(([k]) => k)
        .filter((k) => !keys.has(k)),
    ).toEqual([]);
  });
});

describe('class names', () => {
  const styled = new Set<string>();
  for (const d of model.decls)
    for (const m of d.selector.matchAll(/\.([\w-]+)/g)) styled.add(m[1] ?? '');
  const written = new Map<string, string>();
  for (const [file, source] of model.scripts) {
    for (const m of source.matchAll(/className="([^"]+)"/g)) {
      for (const c of (m[1] ?? '').split(/\s+/)) if (c !== '') written.set(c, file);
    }
    for (const m of source.matchAll(/className=\{`([^`]+)`\}/g)) {
      const fixed = (m[1] ?? '').replace(/\$\{[^}]*\}/g, ' ');
      for (const c of fixed.split(/\s+/)) if (c !== '' && !/[-_]$/.test(c)) written.set(c, file);
    }
  }
  const known = new Set(config.unstyledClasses.known);
  const tailwind = tailwindUtilities(model.webRoot, [...written.keys()]);

  it('are styled by some stylesheet or are Tailwind utilities', async () => {
    const utilities = await tailwind;
    const unstyled = [...written]
      .filter(([c]) => !styled.has(c) && !utilities.has(c) && !known.has(c))
      .map(([c, file]) => `${c} (${file})`);
    expect(unstyled, 'a typo or a missing rule; or list it under unstyledClasses.known').toEqual(
      [],
    );
  });

  it('lists no stale unstyledClasses entry', async () => {
    const utilities = await tailwind;
    const stale = [...known].filter((c) => styled.has(c) || utilities.has(c) || !written.has(c));
    expect(stale, 'now styled or gone: remove from unstyledClasses.known').toEqual([]);
  });

  it('are never both a stylesheet class and a Tailwind utility', async () => {
    const both = await tailwindUtilities(model.webRoot, [...styled]);
    expect(
      [...both],
      'rename the class, or keep the word out with @source not inline() in styles/tailwind.css',
    ).toEqual([]);
  });
});

describe('motion times', () => {
  const allowed = new Map(entries(config.rawTimes));
  const timed = /^(transition|animation)(-duration|-delay)?$/;
  const literal = /(?<![\w-])\d*\.?\d+m?s\b/;
  const raw = model.decls.filter(
    (d) => timed.test(d.prop) && literal.test(d.value) && d.file !== config.tokensFile,
  );

  it('come from the --motion-* tokens, so one change retimes the whole app', () => {
    const wrong = raw
      .filter((d) => !allowed.has(d.file))
      .map((d) => `${d.file}:${d.line} ${d.selector} { ${d.prop}: ${d.value} }`);
    expect(wrong, 'use var(--motion-…), or add a token').toEqual([]);
  });

  it('lists no stale rawTimes entry', () => {
    const stale = [...allowed.keys()].filter((file) => !raw.some((d) => d.file === file));
    expect(stale, 'remove these from rawTimes').toEqual([]);
  });
});
