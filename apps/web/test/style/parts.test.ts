// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { loadModel } from './css-model.ts';
import { findOneOffs, loadParts } from './parts-model.ts';

/**
 * Screens build from the shared parts of docs/design/parts.json (docs/design/components.md). A screen
 * stylesheet that restyles a part's size or spacing, or adds its own chip, pill, tabs, avatar,
 * notice or footer, makes a one-off variant. Known ones are listed under `oneOffs` with the part
 * they should move onto; a new one fails here, and so does a listed one that is gone.
 */

const model = loadModel();
const manifest = loadParts();
const ids = new Set(manifest.parts.map((p) => p.id));
const found = findOneOffs(model, manifest);
const key = (o: { file: string; class: string }) => `${o.file} .${o.class}`;

describe('shared parts', () => {
  it('own classes that some stylesheet styles', () => {
    const styled = new Set(
      model.decls.flatMap((d) => [...d.selector.matchAll(/\.([\w-]+)/g)].map((m) => m[1])),
    );
    const missing = manifest.parts.flatMap((p) =>
      p.css
        .filter(
          (cls) =>
            ![...styled].some(
              (s) =>
                s === cls ||
                (s?.startsWith(`${cls}__`) ?? false) ||
                (s?.startsWith(`${cls}--`) ?? false),
            ),
        )
        .map((cls) => `${p.id}: .${cls}`),
    );
    expect(missing, 'a renamed or removed class in docs/design/parts.json').toEqual([]);
  });

  it('have no new one-off copies in screen stylesheets', () => {
    const listed = new Set([
      ...manifest.oneOffs.map(key),
      ...manifest.parts.flatMap((p) => (p.variants ?? []).map(key)),
    ]);
    const fresh = found.filter((f) => !listed.has(key(f))).map((f) => `${key(f)}: ${f.why}`);
    expect(
      fresh,
      'use the shared part (docs/design/components.md); if a variant is really needed, add it to the part, or list it under oneOffs in docs/design/parts.json with a follow-up',
    ).toEqual([]);
  });

  it('list only one-offs that still exist, each with its part', () => {
    const now = new Set(found.map(key));
    const all = [...manifest.oneOffs, ...manifest.parts.flatMap((p) => p.variants ?? [])];
    expect(
      all.filter((o) => !now.has(key(o))).map(key),
      'stale: remove it from docs/design/parts.json',
    ).toEqual([]);
    expect(
      manifest.oneOffs.filter((o) => !ids.has(o.part) || o.followUp.trim() === '').map(key),
    ).toEqual([]);
  });
});
