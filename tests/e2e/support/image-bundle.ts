import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { REPO_ROOT } from '../harness/paths.ts';

/** What the page gets: the app's image pipeline and the shared file reader of the schema. */
const ENTRY = [
  `export * from '${resolve(REPO_ROOT, 'apps/web/src/features/attachments/image.ts')}';`,
  `export { isCleanImage, readImageFile } from '${resolve(REPO_ROOT, 'packages/schema/src/image-file.ts')}';`,
].join('\n');

/** Global name that the bundle sets on `window`. */
export const PIPELINE_GLOBAL = 'BalanceImage';

/** Same-origin path that serves the bundle in a test (see the spec for why). */
export const PIPELINE_PATH = '/__e2e__/image-pipeline.js';

interface Esbuild {
  build(options: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }>;
}

let cached: Promise<string> | undefined;

/**
 * Bundles the image pipeline module into one script, with the same esbuild that `tsx` (a dev
 * dependency of this package) uses. The production build exposes nothing for tests, and this
 * adds no dependency: the module is compiled from source on the test side only.
 */
export function bundleImagePipeline(): Promise<string> {
  cached ??= (async () => {
    const here = createRequire(import.meta.url);
    const fromTsx = createRequire(here.resolve('tsx'));
    const esbuild = fromTsx('esbuild') as Esbuild;
    const result = await esbuild.build({
      stdin: { contents: ENTRY, resolveDir: REPO_ROOT, loader: 'ts' },
      bundle: true,
      write: false,
      format: 'iife',
      globalName: PIPELINE_GLOBAL,
      platform: 'browser',
      target: 'es2022',
      logLevel: 'silent',
    });
    const file = result.outputFiles[0];
    if (file === undefined) throw new Error('esbuild produced no output');
    return file.text;
  })();
  return cached;
}
