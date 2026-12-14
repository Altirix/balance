// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseColour } from './colour.ts';
import { entries, loadModel, resolveToken, type ThemeName } from './css-model.ts';

/**
 * The colour tokens of both themes, read from the stylesheets without a browser. A token added
 * to light and forgotten in dark, or a dark value with no light one, fails here in a second,
 * long before a screenshot shows it. Allowed exceptions: apps/web/style-check.config.json.
 */

const model = loadModel();
const { config, tokens } = model;

const globRe = (glob: string) =>
  new RegExp(`^${glob.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
const same = entries(config.sameInBothThemes).map(([glob]) => ({ glob, re: globRe(glob) }));
const themed = (name: string) => config.themedPrefixes.some((p) => name.startsWith(p));
const lightThemed = [...tokens.light.keys()].filter(themed);

describe('theme tokens', () => {
  it('reads both themes from the token file', () => {
    expect(lightThemed.length).toBeGreaterThan(10);
    expect(lightThemed.filter((n) => model.tokenLines.dark.has(n)).length).toBeGreaterThan(10);
  });

  it('gives every colour token its own dark value, or says why it keeps one', () => {
    const missing = lightThemed.filter(
      (name) => !model.tokenLines.dark.has(name) && !same.some((s) => s.re.test(name)),
    );
    expect(
      missing.map((n) => `${n} (${config.tokensFile}:${model.tokenLines.light.get(n)})`),
      'add a dark value, or list the token under sameInBothThemes in style-check.config.json',
    ).toEqual([]);
  });

  it('sets no dark token that light lacks', () => {
    const darkOnly = [...model.tokenLines.dark.keys()].filter(
      (n) => !model.tokenLines.light.has(n),
    );
    expect(darkOnly, 'add a light value in the :root block').toEqual([]);
  });

  it('lists no stale sameInBothThemes entry', () => {
    const stale = same
      .filter(({ re }) => !lightThemed.some((n) => re.test(n) && !model.tokenLines.dark.has(n)))
      .map((s) => s.glob);
    expect(stale, 'these now have a dark value or are gone: remove them').toEqual([]);
  });

  it.each<ThemeName>(['light', 'dark'])(
    'resolves every colour token to a colour in %s',
    (theme) => {
      const broken = lightThemed.filter((name) => {
        const value = resolveToken(model, theme, name);
        if (value === undefined) return true;
        // Shadows and gradients hold several colours; a plain colour value must parse.
        return /^(#|rgba?\()/i.test(value) && parseColour(value) === undefined;
      });
      expect(broken, 'a var() that leads nowhere, or a value that is not a colour').toEqual([]);
    },
  );
});
