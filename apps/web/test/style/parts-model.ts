import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { StyleModel } from './css-model.ts';

/*
 * Which stylesheet rules copy or restyle a shared part (docs/design/parts.json) instead of using it.
 * Read by parts.test.ts (part of `pnpm style:check`).
 */

interface PartEntry {
  id: string;
  css: string[];
  /** Restyles elsewhere that are part of the part's design (the desktop header, a tall sheet). */
  variants?: { file: string; class: string; why: string }[];
}

interface OneOff {
  file: string;
  class: string;
  part: string;
  /** What the screen does by hand, and what moving it onto the part means. */
  followUp: string;
}

export interface PartsManifest {
  parts: PartEntry[];
  oneOffs: OneOff[];
}

const REPO_ROOT = resolve(fileURLToPath(new URL('../../../..', import.meta.url)));

export function loadParts(): PartsManifest {
  return JSON.parse(
    readFileSync(resolve(REPO_ROOT, 'docs/design/parts.json'), 'utf8'),
  ) as PartsManifest;
}

/** Words that name a kind of part: a class with one of them is a part or a copy of one. */
const PART_WORDS =
  /(^|-)(chips?|pills?|segments?|segmented|tabs|avatars?|notices?|banner|empty|actions|footer|field|switch|stepper|hero|button)($|-)/;

/** Properties that set a part's size or spacing: restyling these elsewhere makes a variant. */
const SIZE_PROPS =
  /^(width|height|min-height|min-width|padding(-\w+)?|font-size|border(-\w+)?-radius|gap|row-gap|column-gap)$/;

/** The gallery restyles parts only to lay them out in frames. */
const SKIP_FILES = /(^|\/)design\/parts\//;

/** `.split-line__name--x` → `split-line`. */
const block = (cls: string) => cls.replace(/(__|--).*$/, '');

const classesOf = (selector: string) =>
  [...selector.matchAll(/\.([\w-]+)/g)].map((m) => m[1] ?? '');

/** A one-off, as found in the stylesheets (`followUp` comes from the manifest). */
export type Finding = Omit<OneOff, 'followUp'> & { why: string };

export function findOneOffs(model: StyleModel, manifest: PartsManifest): Finding[] {
  const owners = manifest.parts.flatMap((p) => p.css.map((cls) => ({ cls, part: p.id })));
  const ownerOf = (cls: string) =>
    owners.find(
      (o) => cls === o.cls || cls.startsWith(`${o.cls}__`) || cls.startsWith(`${o.cls}--`),
    );
  // A part's home: the files with a rule for the bare class (`.member-avatar { … }`).
  const home = new Map<string, Set<string>>();
  for (const d of model.decls) {
    const bare = /^\.([\w-]+)$/.exec(d.selector.trim())?.[1];
    if (bare !== undefined) home.set(bare, (home.get(bare) ?? new Set()).add(d.file));
  }
  const found = new Map<string, Finding>();
  for (const d of model.decls) {
    if (SKIP_FILES.test(d.file)) continue;
    for (const cls of classesOf(d.selector)) {
      const owner = ownerOf(cls);
      const name = block(cls);
      const key = `${d.file} ${name}`;
      if (owner === undefined) {
        if (PART_WORDS.test(name) && !found.has(key)) {
          found.set(key, { file: d.file, class: name, part: '', why: 'looks like a part' });
        }
        continue;
      }
      if (!SIZE_PROPS.test(d.prop)) continue;
      const homes = home.get(name) ?? home.get(owner.cls);
      if (homes === undefined || homes.has(d.file)) continue;
      if (!found.has(key)) {
        found.set(key, {
          file: d.file,
          class: name,
          part: owner.part,
          why: `${d.selector} sets ${d.prop}`,
        });
      }
    }
  }
  return [...found.values()];
}
