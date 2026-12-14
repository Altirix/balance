/** Colour values as CSS writes them, and the WCAG contrast between two of them. */

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const NAMED: Record<string, string> = {
  black: '#000000',
  white: '#ffffff',
  transparent: '#00000000',
};

function channel(part: string): number {
  return part.endsWith('%') ? (parseFloat(part) / 100) * 255 : parseFloat(part);
}

function alpha(part: string | undefined): number {
  if (part === undefined) return 1;
  return part.endsWith('%') ? parseFloat(part) / 100 : parseFloat(part);
}

/** A hex, rgb() / rgba() or named colour; undefined for anything else (gradients, var(), ...). */
export function parseColour(text: string): Rgba | undefined {
  const value = (NAMED[text.trim().toLowerCase()] ?? text).trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,8})$/.exec(value)?.[1];
  if (hex !== undefined) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex;
    if (full.length !== 6 && full.length !== 8) return undefined;
    const at = (i: number) => parseInt(full.slice(i, i + 2), 16);
    return { r: at(0), g: at(2), b: at(4), a: full.length === 8 ? at(6) / 255 : 1 };
  }
  const fn = /^rgba?\(([^)]*)\)$/.exec(value)?.[1];
  if (fn === undefined) return undefined;
  const [rgb, a] = fn.includes('/') ? fn.split('/') : [fn, undefined];
  const parts = (rgb ?? '').split(/[\s,]+/).filter(Boolean);
  const commaAlpha = a === undefined && parts.length === 4 ? parts.pop() : a?.trim();
  if (parts.length !== 3) return undefined;
  const [r, g, b] = parts.map(channel) as [number, number, number];
  return { r, g, b, a: alpha(commaAlpha) };
}

/** `top` drawn over an opaque `bottom`. */
export function over(top: Rgba, bottom: Rgba): Rgba {
  const mix = (t: number, b: number) => t * top.a + b * (1 - top.a);
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a: 1 };
}

function luminance({ r, g, b }: Rgba): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG 2 contrast ratio of two opaque colours, 1 to 21. */
export function contrast(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Colour literals written in a CSS value: hex, rgb(), hsl() and the named colours above. */
export function colourLiterals(value: string): string[] {
  const withoutVars = value.replace(/var\([^()]*(?:\([^()]*\))?[^()]*\)/g, '');
  const found = withoutVars.match(
    /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\([^)]*\)|\b(?:black|white)\b/gi,
  );
  return (found ?? []).map((c) => c.toLowerCase().replace(/\s+/g, ' '));
}
