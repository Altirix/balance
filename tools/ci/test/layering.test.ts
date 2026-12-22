import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The allowed workspace dependency graph (claude/02-architecture.md section 2).
// Imports in `src` are checked by the layering rules in eslint.config.js. This test checks the
// package.json files, so a new dependency edge needs a change here, in review.
const ALLOWED: Record<string, string[]> = {
  '@balance/schema': [],
  '@balance/core': ['@balance/schema'],
  '@balance/receipt-reader': ['@balance/core', '@balance/schema'],
  '@balance/api': ['@balance/core', '@balance/schema'],
  '@balance/worker': ['@balance/api', '@balance/core', '@balance/schema'],
  // tools-ci: only the checks its tests run (devDependencies); `src` may not import it.
  '@balance/web': [
    '@balance/core',
    '@balance/receipt-reader',
    '@balance/schema',
    '@balance/tools-ci',
  ],
  '@balance/e2e': ['@balance/api', '@balance/core', '@balance/schema', '@balance/tools-ci'],
  '@balance/eval': ['@balance/api', '@balance/receipt-reader', '@balance/schema'],
  '@balance/tools-ci': [],
  '@balance/tools-docs': [],
};

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const WORKSPACE_DIRS = ['packages', 'apps', 'tools', 'tests'];

interface Manifest {
  name: string;
  dir: string;
  workspaceDeps: string[];
  fields: Record<string, Record<string, string>>;
}

function readManifests(): Manifest[] {
  const found: Manifest[] = [];
  for (const group of WORKSPACE_DIRS) {
    const groupDir = join(ROOT, group);
    if (!existsSync(groupDir)) continue;
    for (const entry of readdirSync(groupDir, { withFileTypes: true })) {
      const file = join(groupDir, entry.name, 'package.json');
      if (!entry.isDirectory() || !existsSync(file)) continue;
      const json = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
      const fields: Record<string, Record<string, string>> = {};
      for (const key of [
        'dependencies',
        'devDependencies',
        'peerDependencies',
        'optionalDependencies',
      ]) {
        const value = json[key];
        if (value && typeof value === 'object') fields[key] = value as Record<string, string>;
      }
      const names = Object.values(fields).flatMap((deps) => Object.keys(deps));
      found.push({
        name: String(json.name),
        dir: `${group}/${entry.name}`,
        workspaceDeps: [...new Set(names.filter((n) => n.startsWith('@balance/')))].sort(),
        fields,
      });
    }
  }
  return found;
}

describe('workspace layering', () => {
  const manifests = readManifests();

  it('knows every workspace package (a new package needs a row in ALLOWED)', () => {
    expect(manifests.map((m) => m.name).sort()).toEqual(Object.keys(ALLOWED).sort());
  });

  it.each(manifests.map((m) => [m.name, m] as const))(
    '%s depends only on the allowed workspace packages',
    (_name, manifest) => {
      const allowed = [...(ALLOWED[manifest.name] ?? [])].sort();
      const extra = manifest.workspaceDeps.filter((dep) => !allowed.includes(dep));
      expect(extra, `${manifest.dir} has forbidden workspace dependencies`).toEqual([]);
    },
  );

  it('declares workspace dependencies with the workspace: protocol', () => {
    for (const manifest of manifests) {
      for (const deps of Object.values(manifest.fields)) {
        for (const [dep, range] of Object.entries(deps)) {
          if (dep.startsWith('@balance/')) {
            expect(range, `${manifest.dir} ${dep}`).toBe('workspace:*');
          }
        }
      }
    }
  });

  it('has no dependency cycle', () => {
    const graph = new Map(manifests.map((m) => [m.name, m.workspaceDeps]));
    const state = new Map<string, 'open' | 'done'>();
    const visit = (name: string, trail: string[]): void => {
      if (state.get(name) === 'done') return;
      expect(state.get(name), `cycle: ${[...trail, name].join(' -> ')}`).toBeUndefined();
      state.set(name, 'open');
      for (const dep of graph.get(name) ?? []) visit(dep, [...trail, name]);
      state.set(name, 'done');
    };
    for (const name of graph.keys()) visit(name, []);
  });
});
