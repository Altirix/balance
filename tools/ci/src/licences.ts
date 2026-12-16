/*
 * Licence check of the production dependencies (the packages a server or browser runs). Fails
 * when one has a licence outside the allow-list of licences.config.json, and writes a Markdown
 * report of all of them. Balance is PolyForm Noncommercial 1.0.0, so the list holds licences that may be combined
 * with it. Dev tools are not checked: they never ship.
 * Usage: tsx src/licences.ts [--report <file.md>]
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { REPO_ROOT, runIfMain, toolConfig } from './config.js';

export interface LicencesConfig {
  /** SPDX ids that may ship with Balance. */
  allowed: string[];
  /** Packages allowed despite their licence field, by name, each with the reason. */
  packages: Record<string, string>;
}

interface PnpmPackage {
  name: string;
  versions: string[];
}

/** The output of `pnpm licenses list --json`: packages grouped by licence. */
export type PnpmLicences = Record<string, PnpmPackage[]>;

/**
 * Whether an SPDX expression is allowed: `A OR B` needs one side, `A AND B` both, brackets group.
 * A `WITH` exception and a `+` suffix are judged by the licence they follow.
 */
export function isAllowed(expression: string, allowed: ReadonlySet<string>): boolean {
  const tokens = expression.match(/\(|\)|[^\s()]+/g) ?? [];
  let at = 0;
  const atom = (): boolean => {
    const token = tokens[at++];
    if (token === '(') {
      const value = anyOf();
      at += 1; // ')'
      return value;
    }
    if (tokens[at] === 'WITH') at += 2;
    return token !== undefined && allowed.has(token.replace(/\+$/, ''));
  };
  const allOf = (): boolean => {
    let value = atom();
    while (tokens[at] === 'AND') {
      at += 1;
      value = atom() && value;
    }
    return value;
  };
  const anyOf = (): boolean => {
    let value = allOf();
    while (tokens[at] === 'OR') {
      at += 1;
      value = allOf() || value;
    }
    return value;
  };
  return tokens.length > 0 && anyOf();
}

export interface LicenceResult {
  /** `name@version (licence)` of each package that is not allowed. */
  refused: string[];
  report: string;
}

export function checkLicences(list: PnpmLicences, config: LicencesConfig): LicenceResult {
  const allowed = new Set(config.allowed);
  const refused: string[] = [];
  const rows: string[] = [];
  const licences = Object.keys(list).sort((a, b) => a.localeCompare(b));
  for (const licence of licences) {
    const packages = list[licence] ?? [];
    const ok = isAllowed(licence, allowed);
    for (const pkg of packages) {
      const reason = config.packages[pkg.name];
      const label = `${pkg.name}@${pkg.versions.join(', ')}`;
      if (!ok && reason === undefined) refused.push(`${label} (${licence})`);
      const note = ok ? '' : (reason ?? '**not allowed**');
      rows.push(`| ${pkg.name} | ${pkg.versions.join(', ')} | ${licence} | ${note} |`);
    }
  }
  const count = rows.length;
  const report = [
    '# Licences of the production dependencies',
    '',
    `${count} packages. Allowed licences and exceptions: tools/ci/licences.config.json.`,
    '',
    '| Package | Version | Licence | Note |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');
  return { refused, report };
}

runIfMain(import.meta.url, () => {
  const { values } = parseArgs({ options: { report: { type: 'string' } } });
  const json = execFileSync('pnpm', ['licenses', 'list', '--prod', '--json'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const result = checkLicences(
    JSON.parse(json) as PnpmLicences,
    toolConfig<LicencesConfig>('licences.config.json'),
  );
  if (values.report !== undefined) writeFileSync(values.report, result.report);
  if (result.refused.length > 0) {
    console.error(
      'Production dependencies with a licence that is not allowed:\n' +
        result.refused.map((line) => `  ${line}`).join('\n') +
        '\nReplace the package, or add the licence (or the package, with a reason) to ' +
        'tools/ci/licences.config.json once it is known to be fit to ship under PolyForm Noncommercial 1.0.0.',
    );
    process.exitCode = 1;
    return;
  }
  console.log('Licences: every production dependency has an allowed licence.');
});
