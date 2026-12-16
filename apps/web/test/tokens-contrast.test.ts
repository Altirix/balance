import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Contrast of the colour tokens (styles/tokens.css), light and dark. Text needs 4.5:1 (WCAG AA
 * for normal text); marks that are not text (focus ring, bars, the accent fill) need 3:1. Each
 * pair is a foreground and the background it is drawn on in the app. A new pair in the CSS gets
 * a row here, so a later change of a value cannot drop below the bar unnoticed.
 */

const css = readFileSync(resolve(__dirname, '../src/styles/tokens.css'), 'utf8');

type Theme = Record<string, string>;

/** The custom properties of the first block opened by `opener` (`:root {`) after `from`. */
function rootBlock(text: string, from: number, opener = ':root {'): Theme {
  const start = text.indexOf(opener, from);
  if (start < 0) throw new Error('no :root block');
  const end = text.indexOf('}', start);
  const body = text.slice(start, end).replace(/\/\*[\s\S]*?\*\//g, '');
  const out: Theme = {};
  for (const match of body.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) {
    const [, name, value] = match;
    if (name !== undefined && value !== undefined) out[name] = value.trim();
  }
  return out;
}

const light = rootBlock(css, 0);
const dark: Theme = { ...light, ...rootBlock(css, 0, ":root[data-theme='dark'] {") };

/** The colour of a token, following `var(--other)` references. Hex only. */
function hex(theme: Theme, name: string): string {
  let value = theme[name];
  for (let i = 0; value !== undefined && value.startsWith('var(') && i < 5; i += 1) {
    value = theme[value.slice(6, -1)];
  }
  if (value === undefined || !/^#[0-9a-f]{6}$/i.test(value)) {
    throw new Error(`--${name} is not a six-digit hex colour: ${String(value)}`);
  }
  return value;
}

function luminance(colour: string): number {
  const channel = (i: number) => {
    const c = parseInt(colour.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Every plain background a text colour sits on. */
const PLAIN = [
  'color-bg',
  'color-surface',
  'color-sunken',
  'color-accent-soft',
  'color-accent-tint',
];

const TEXT_PAIRS: [string, string[]][] = [
  [
    'color-text',
    [
      ...PLAIN,
      'color-error-bg',
      'color-success-bg',
      'color-warning-bg',
      'color-info-bg',
      'color-note-bg',
      'color-skeleton',
    ],
  ],
  ['color-text-muted', [...PLAIN, 'color-note-bg', 'color-skeleton']],
  ['color-accent-text', PLAIN],
  ['color-accent-strong', ['color-accent-tint', 'color-accent-soft']],
  ['color-on-primary', ['color-primary', 'color-primary-hover', 'color-primary-pressed']],
  ['color-on-header', ['color-header-bg']],
  ['color-pill-text', ['color-pill-bg']],
  ['color-pill-dark-text', ['color-pill-dark-bg']],
  ['color-error', [...PLAIN, 'color-error-bg']],
  ['color-on-error', ['color-error']],
  ['color-success', ['color-bg', 'color-surface', 'color-sunken', 'color-success-bg']],
  ['color-warning', ['color-bg', 'color-surface', 'color-warning-bg']],
  ['color-conflict-text', ['color-bg', 'color-surface']],
  ['color-info', ['color-bg', 'color-surface', 'color-info-bg']],
  // Search (boards Expenses, SearchB, ExpensesSearchMistakes).
  ['color-chip-text', ['color-accent-tint']],
  ['color-accent-text', ['color-accent-tint', 'color-offer-bg']],
  ['color-chip-error-text', ['color-chip-error-bg']],
  ['cat-red-fg', ['cat-red-bg']],
  ['cat-orange-fg', ['cat-orange-bg']],
  ['cat-amber-fg', ['cat-amber-bg']],
  ['cat-lime-fg', ['cat-lime-bg']],
  ['cat-green-fg', ['cat-green-bg']],
  ['cat-teal-fg', ['cat-teal-bg']],
  ['cat-cyan-fg', ['cat-cyan-bg']],
  ['cat-sky-fg', ['cat-sky-bg']],
  ['cat-blue-fg', ['cat-blue-bg']],
  ['cat-indigo-fg', ['cat-indigo-bg']],
  ['cat-violet-fg', ['cat-violet-bg']],
  ['cat-purple-fg', ['cat-purple-bg']],
  ['cat-fuchsia-fg', ['cat-fuchsia-bg']],
  ['cat-pink-fg', ['cat-pink-bg']],
  ['cat-brown-fg', ['cat-brown-bg']],
  ['cat-slate-fg', ['cat-slate-bg']],
  ...[0, 1, 2, 3, 4].map((i): [string, string[]] => [`color-heat-ink-${i}`, [`color-heat-${i}`]]),
  ...[0, 1, 2, 3].map((i): [string, string[]] => [
    `color-avatar-${i}-text`,
    [`color-avatar-${i}-bg`],
  ]),
];

const MARK_PAIRS: [string, string[]][] = [
  ['color-focus', ['color-bg', 'color-surface']],
  ['color-primary', ['color-bg', 'color-surface']],
  ['color-dot', ['color-bg', 'color-surface']],
  // The sign and £ of a balance hero: 40px bold text, so large-text 3:1 applies (sheet 02c).
  ['color-amount-owes-sign', ['color-bg']],
  ['color-amount-owed-sign', ['color-bg']],
];

describe.each([
  ['light', light],
  ['dark', dark],
])('colour tokens, %s', (_name, theme) => {
  it.each(TEXT_PAIRS)('--%s reads at 4.5:1 or more on its backgrounds', (fg, backgrounds) => {
    for (const bg of backgrounds) {
      expect(ratio(hex(theme, fg), hex(theme, bg)), `--${fg} on --${bg}`).toBeGreaterThanOrEqual(
        4.5,
      );
    }
  });

  it.each(MARK_PAIRS)('--%s shows at 3:1 or more on its backgrounds', (fg, backgrounds) => {
    for (const bg of backgrounds) {
      expect(ratio(hex(theme, fg), hex(theme, bg)), `--${fg} on --${bg}`).toBeGreaterThanOrEqual(3);
    }
  });

  it('heat cells go from light to dark in one direction', () => {
    const steps = [0, 1, 2, 3, 4].map((i) => luminance(hex(theme, `color-heat-${i}`)));
    const rising = steps.every((v, i) => i === 0 || v > (steps[i - 1] ?? 0));
    const falling = steps.every((v, i) => i === 0 || v < (steps[i - 1] ?? 0));
    expect(rising || falling).toBe(true);
  });
});

describe('contrast helper', () => {
  it('matches known WCAG ratios', () => {
    expect(ratio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(ratio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
    expect(ratio('#767676', '#ffffff')).toBeCloseTo(4.54, 2);
  });
});
