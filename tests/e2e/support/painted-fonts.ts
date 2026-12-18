import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { REPO_ROOT } from '../harness/paths.ts';

/**
 * Which fonts really painted the text of a page: the app's own web fonts, or a system fallback.
 *
 * CSS can name the right family and the text still falls back (a face that failed to load, a
 * control that does not inherit `font`, a character the subset lacks). Chromium reports the font
 * that drew each run of text (`CSS.getPlatformFontsForNode`); every run must come from one of the
 * self-hosted families. Those families are read from the app's own @font-face rules
 * (apps/web/src/styles/fonts.css), so a new or renamed face needs no change here.
 */

/** The parts of the DevTools protocol's DOM node and font usage read here. */
interface DomNode {
  nodeId: number;
  nodeType: number;
  nodeName: string;
  nodeValue?: string;
  children?: DomNode[];
  shadowRoots?: DomNode[];
}
interface FontUsage {
  familyName: string;
  isCustomFont: boolean;
  glyphCount: number;
}

const FONTS_CSS = resolve(REPO_ROOT, 'apps/web/src/styles/fonts.css');

/** The families the app ships, from its @font-face rules. */
export function appFontFamilies(css = readFileSync(FONTS_CSS, 'utf8')): string[] {
  const families = [...css.matchAll(/font-family:\s*['"]?([^'";]+?)['"]?\s*;/g)].map((m) => m[1]!);
  return [...new Set(families)];
}

const FAMILIES = appFontFamilies();

/** One element whose text, or part of it, was drawn by a font the app does not ship. */
export interface FallbackText {
  /** The start of the element's HTML, enough to find it. */
  element: string;
  /** Each font that drew some of its text and is not one of the app's, with the glyph count. */
  fonts: string[];
}

/** True when the element has text of its own (not only through its children). */
function hasOwnText(node: DomNode): boolean {
  if (node.nodeName === 'INPUT' || node.nodeName === 'TEXTAREA') return true;
  return (node.children ?? []).some(
    (child) => child.nodeType === 3 && (child.nodeValue ?? '').trim() !== '',
  );
}

function isAppFont(font: FontUsage): boolean {
  // `familyName` is the face's full name ("Inter SemiBold", "Maple Mono Medium").
  return font.isCustomFont && FAMILIES.some((family) => font.familyName.startsWith(family));
}

/** Every element of the page whose text was drawn, in part, by a font the app does not ship. */
export async function fallbackText(page: Page): Promise<FallbackText[]> {
  await page.evaluate(() => document.fonts.ready);
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
    const found: FallbackText[] = [];
    const stack: DomNode[] = [root];
    while (stack.length > 0) {
      const node = stack.pop()!;
      stack.push(...(node.children ?? []), ...(node.shadowRoots ?? []));
      if (node.nodeType !== 1 || !hasOwnText(node)) continue;
      const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId: node.nodeId });
      const others = fonts.filter((font) => !isAppFont(font));
      if (others.length === 0) continue;
      const { outerHTML } = await cdp.send('DOM.getOuterHTML', { nodeId: node.nodeId });
      found.push({
        element: outerHTML.slice(0, 160),
        fonts: others.map((font) => `${font.familyName} (${font.glyphCount} glyphs)`),
      });
    }
    return found;
  } finally {
    await cdp.detach();
  }
}
