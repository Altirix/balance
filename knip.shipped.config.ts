import type { KnipConfig } from 'knip';
import base from './knip.json' with { type: 'json' };

/**
 * `pnpm knip` counts a test as a use, so code that only its own test calls stays for ever. This
 * looks at what ships alone: an export that no shipped file uses fails. Mark one that a test
 * needs to reach with `@internal` and say why.
 */
export default {
  workspaces: { 'apps/web': { entry: base.workspaces['apps/web'].entry } },
  ignoreWorkspaces: ['tests/*', 'tools/*'],
  ignoreExportsUsedInFile: true,
} satisfies KnipConfig;
