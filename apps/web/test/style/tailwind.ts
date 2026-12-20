import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile } from 'tailwindcss';

/** The Tailwind entry (theme, variants, the candidates it keeps out); its sources are not scanned. */
const ENTRY = 'src/styles/tailwind.css';

/** A class name as a CSS selector writes it (`mt-0.5` → `mt-0\.5`). */
const escape = (name: string) => name.replace(/[^\w-]/g, (c) => `\\${c}`);

/**
 * The names among `candidates` that the Tailwind entry builds a utility for: with the theme of
 * tokens only, a misspelt or off-token class (`bg-red-500`, `p-4.5`) builds nothing.
 */
export async function tailwindUtilities(
  webRoot: string,
  candidates: string[],
): Promise<Set<string>> {
  const compiler = await compile(readFileSync(join(webRoot, ENTRY), 'utf8'), { base: webRoot });
  const css = compiler.build(candidates);
  return new Set(candidates.filter((c) => css.includes(`.${escape(c)}`)));
}
