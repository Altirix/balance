// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { loadModel } from './css-model.ts';

/**
 * Every screen shares one header pill: the start screen's bar looked different from the group
 * screens' (the person, 18 Dec). Its shape (height, padding, frame, corner) comes from the shared
 * header rules alone: components.css, and desktop.css for a wide window. A screen's own stylesheet
 * may place the pill (width, margins), never reshape it.
 */

const model = loadModel();
const SHARED = ['src/styles/components.css', 'src/styles/desktop.css'];
const PILL = /\.app-header(__inner)?(?![\w-])\s*$/;
const SHAPE =
  /^(height|min-height|padding(-top|-bottom|-block|-block-start|-block-end)?|border(-width|-radius)?|background(-color)?|box-shadow)$/;

describe('the header pill', () => {
  it('gets its height from the one token, which no screen sets again', () => {
    expect(model.tokens.light.get('--size-header')).toBeDefined();
    const sets = model.decls
      .filter((d) => d.prop === '--size-header')
      .map((d) => `${d.file}:${d.line} ${d.selector}`);
    expect(sets).toEqual([]);
  });

  it('is shaped only by the shared header rules', () => {
    const reshaped = model.decls
      .filter((d) => !SHARED.some((file) => d.file.endsWith(file)))
      .filter((d) => d.selector.split(',').some((s) => PILL.test(s.trim())))
      .filter((d) => SHAPE.test(d.prop))
      .map((d) => `${d.file}:${d.line} ${d.selector} { ${d.prop}: ${d.value} }`);
    expect(reshaped).toEqual([]);
  });
});
