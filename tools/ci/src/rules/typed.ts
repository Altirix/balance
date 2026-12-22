/**
 * Every code file is checked. A file outside the `include` of the tsconfig files that
 * `pnpm typecheck` runs has no types checked, and nothing says so: the service worker's own file
 * was such a file, and so were the build's config files. This reads every tsconfig a package's
 * `typecheck` script names, and fails on a TypeScript file, or a script the app serves as it is
 * (`apps/x/public`), that none of them takes in.
 * Run: pnpm typed:check
 */
import { dirname, relative, resolve } from 'node:path';
import ts from 'typescript';
import { readJson } from '../config';
import { newReport, type Git, type Report } from './shared';

const CODE = /^(apps|packages|tools|tests)\/.+\.tsx?$|^apps\/[^/]+\/public\/.+\.js$/;

/** The files that one tsconfig takes in, by path from `root`. */
function filesOf(root: string, config: string): string[] {
  const read = ts.readConfigFile(config, (path) => ts.sys.readFile(path));
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(config));
  return parsed.fileNames.map((file) => relative(root, file).replaceAll('\\', '/'));
}

/** The tsconfig files that a `typecheck` script names. */
function configsOf(script: string): string[] {
  return [...script.matchAll(/-p (\S+)/g)].flatMap((match) => match[1] ?? []);
}

export function typedCheck(git: Git): Report {
  const report = newReport('Every code file is typechecked');
  const files = (git.run(['ls-files']) ?? '').split('\n');
  const checked = new Set<string>();
  for (const manifest of files.filter((file) => /^\w+\/[^/]+\/package\.json$/.test(file))) {
    const path = resolve(git.root, manifest);
    const { scripts } = readJson<{ scripts?: Record<string, string> }>(path);
    for (const config of configsOf(scripts?.typecheck ?? ''))
      for (const file of filesOf(git.root, resolve(dirname(path), config))) checked.add(file);
  }
  report.lines.push(`Files typechecked: ${checked.size}.`);
  for (const file of files.filter((path) => CODE.test(path) && !checked.has(path)))
    report.errors.push(`${file} is in no tsconfig that \`pnpm typecheck\` runs. Add it to one.`);
  return report;
}
