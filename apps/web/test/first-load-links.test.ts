import type { Rolldown } from 'vite';
import { describe, expect, it } from 'vitest';
import { preloadTags } from '../first-load';

/** The parts of a build's output that the links are made from. */
function bundleOf(files: Record<string, object>): Rolldown.OutputBundle {
  return Object.fromEntries(
    Object.entries(files).map(([fileName, file]) => [fileName, { fileName, ...file }]),
  ) as unknown as Rolldown.OutputBundle;
}

const chunk = (id: string, imports: string[] = [], css: string[] = []) => ({
  type: 'chunk',
  isEntry: id === 'main',
  moduleIds: [id],
  imports,
  viteMetadata: { importedCss: new Set(css) },
});

const build = bundleOf({
  'main.js': chunk('main', [], ['main.css']),
  'landing.js': chunk('landing', ['main.js', 'foot.js'], ['landing.css']),
  'foot.js': chunk('foot', ['main.js'], ['foot.css']),
  'scan.js': chunk('scan', ['main.js', 'foot.js']),
  'text-a1.woff2': { type: 'asset', names: ['text.woff2'] },
});

describe('preload links of index.html', () => {
  it('name the chunk of a module, all it imports and its fonts, but not the start files', () => {
    const tags = preloadTags(build, ['landing'], ['text.woff2']);

    expect(tags.map((tag) => [tag.attrs?.['rel'], tag.attrs?.['href']])).toEqual([
      ['modulepreload', '/landing.js'],
      ['modulepreload', '/foot.js'],
      ['preload', '/landing.css'],
      ['preload', '/foot.css'],
      ['preload', '/text-a1.woff2'],
    ]);
  });

  it('link a file shared by two modules once', () => {
    const tags = preloadTags(build, ['landing', 'scan'], []);

    expect(tags.filter((tag) => tag.attrs?.['href'] === '/foot.js')).toHaveLength(1);
  });

  it('stop the build when a module or a font was renamed, rather than leave its link out', () => {
    expect(() => preloadTags(build, ['gone'], [])).toThrow('No chunk holds gone');
    expect(() => preloadTags(build, [], ['gone.woff2'])).toThrow('no font gone.woff2');
  });
});
