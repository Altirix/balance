import { fileURLToPath } from 'node:url';
import type { HtmlTagDescriptor, Plugin, Rolldown } from 'vite';

/*
 * Writes preload links into index.html for what the start page draws with. Without them the browser
 * learns of each file only from the one before it (the start script, then the copy of the lazy
 * screens and the start page's chunk, then the fonts), so a slow phone waits a round trip for each.
 */

const path = (file: string) => fileURLToPath(new URL(file, import.meta.url));

/** The modules that the start page loads on first use (app/routes.tsx, i18n/index.ts). */
const MODULES = [path('./src/i18n/en.lazy.ts'), path('./src/screens/landing/index.ts')];

/** The two weights at the top of the start page: 300 for its title and text, 500 for its controls. */
const FONTS = ['maple-mono-300.woff2', 'maple-mono-500.woff2'];

/** The links for `modules`, with the chunks and styles they import, and for `fonts`. */
export function preloadTags(
  bundle: Rolldown.OutputBundle,
  modules: readonly string[],
  fonts: readonly string[],
): HtmlTagDescriptor[] {
  const files = Object.values(bundle);
  const scripts = new Set<string>();
  const styles = new Set<string>();

  const add = (chunk: Rolldown.OutputChunk) => {
    // The start script is in the page already.
    if (chunk.isEntry || scripts.has(chunk.fileName)) return;
    scripts.add(chunk.fileName);
    for (const css of chunk.viteMetadata?.importedCss ?? []) styles.add(css);
    for (const name of chunk.imports) {
      const next = bundle[name];
      if (next?.type === 'chunk') add(next);
    }
  };
  for (const id of modules) {
    const chunk = files.find((file) => file.type === 'chunk' && file.moduleIds.includes(id));
    if (chunk?.type !== 'chunk') throw new Error(`No chunk holds ${id}`);
    add(chunk);
  }
  const fontFiles = fonts.map((name) => {
    const font = files.find((file) => file.type === 'asset' && file.names.includes(name));
    if (font === undefined) throw new Error(`The build has no font ${name}`);
    return font.fileName;
  });

  const link = (file: string, attrs: Record<string, string>): HtmlTagDescriptor => ({
    tag: 'link',
    // Fetched as the app itself fetches it later (CORS mode), or the browser would fetch it twice.
    attrs: { ...attrs, crossorigin: true, href: `/${file}` },
    injectTo: 'head',
  });
  return [
    ...[...scripts].map((file) => link(file, { rel: 'modulepreload' })),
    ...[...styles].map((file) => link(file, { rel: 'preload', as: 'style' })),
    ...fontFiles.map((file) => link(file, { rel: 'preload', as: 'font', type: 'font/woff2' })),
  ];
}

export function preloadFirstScreen(): Plugin {
  return {
    name: 'balance-preload-first-screen',
    transformIndexHtml: {
      order: 'post',
      // Only a build has a bundle: the dev server serves each module by itself.
      handler: (_html, { bundle }) => (bundle ? preloadTags(bundle, MODULES, FONTS) : []),
    },
  };
}
