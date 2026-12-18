// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { loadModel } from './css-model.ts';

/**
 * Typing a value draws one line under it, never a box or a ring (the person, 18 Dec). The line
 * comes from one rule in forms.css (`.input` and `.typed-line`); the stylesheet of a field that
 * carries `typed-line` must not draw a frame of its own, or that field would look different from
 * the rest again.
 */

const model = loadModel();
const FORMS = 'src/styles/forms.css';
const FRAME =
  /^(border(-top|-right|-left)?(-width|-style|-color)?|border-radius|outline|outline-width|box-shadow)$/;

/** The other classes of every element a component marks `typed-line`. */
function typedClasses(): Set<string> {
  const classes = new Set<string>();
  for (const source of model.scripts.values()) {
    for (const m of source.matchAll(/className="([^"]*\btyped-line\b[^"]*)"/g)) {
      for (const cls of (m[1] ?? '').split(/\s+/))
        if (cls !== '' && cls !== 'typed-line') classes.add(cls);
    }
  }
  return classes;
}

/** A selector that styles the element of `cls` itself, in any state (":focus-within", "[data-…]"). */
function stylesItself(selector: string, cls: string): boolean {
  return selector
    .split(',')
    .map(
      (s) =>
        s
          .trim()
          .split(/[\s>+~]+/)
          .at(-1) ?? '',
    )
    .some((last) => new RegExp(`\\.${cls}(?![\\w-])`).test(last));
}

describe('typed values', () => {
  it('mark their fields typed-line', () => {
    expect([...typedClasses()]).toEqual(expect.arrayContaining(['stepper', 'split-line__money']));
  });

  it('get no frame from any other stylesheet', () => {
    const classes = [...typedClasses()];
    const frames = model.decls
      .filter((d) => !d.file.endsWith(FORMS) && FRAME.test(d.prop))
      .filter((d) => classes.some((cls) => stylesItself(d.selector, cls)))
      .map((d) => `${d.file}:${d.line} ${d.selector} { ${d.prop}: ${d.value} }`);
    expect(frames).toEqual([]);
  });
});
