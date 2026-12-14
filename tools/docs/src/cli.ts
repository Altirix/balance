/**
 * Checks Markdown docs: every check of lint.ts, and every Mermaid block must render.
 *
 * Usage: pnpm --filter @balance/tools-docs lint:docs [--no-mermaid] [paths...]
 * With no paths, the globs of docs-lint.config.json (relative to the repo root) are read.
 * Exit code 1 when a Mermaid block fails to render or a failing check finds anything.
 */
import { glob, readFile } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { extractMermaidBlocks } from './extract';
import { checkText, type TextIssue } from './text-check';
import { checkReleaseWording, type ReleaseWordingConfig } from './release-wording';
import { renderMermaid, runPool, type RenderResult } from './mermaid-check';

const TOOL_DIR = resolve(import.meta.dirname, '..');
const REPO_ROOT = resolve(TOOL_DIR, '../..');

interface Config extends LintSettings {
  globs: string[];
  parallelism: number;
  puppeteerExecutablePath: string;
  mmdcPath: string;
  renderTimeoutMs: number;
}

/** The first output line that mentions an error, else the first line. */
export function firstErrorLine(output: string): string {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
  return lines.find((line) => /error/i.test(line)) ?? lines[0] ?? 'mmdc exited with a non-zero status';
}

async function loadConfig(): Promise<LintConfig> {
  const path = resolve(TOOL_DIR, 'docs-lint.config.json');
  const config = JSON.parse(await readFile(path, 'utf8')) as LintConfig;
  return { ...config, mmdcPath: resolve(TOOL_DIR, config.mmdcPath) };
}

/** The files the configured globs (relative to the repo root) match, sorted. */
async function expandGlobs(globs: string[]): Promise<string[]> {
  const files = new Set<string>();
  for (const pattern of globs) {
    for await (const file of glob(pattern, { cwd: REPO_ROOT })) files.add(resolve(REPO_ROOT, file));
  }
  return [...files].sort();
}

async function main(argv: string[]): Promise<number> {
  const noMermaid = argv.includes('--no-mermaid');
  // pnpm forwards a literal "--" separator to the script; it is not a path.
  const paths = argv.filter((arg) => arg !== '--no-mermaid' && arg !== '--');
  const unknownFlag = paths.find((arg) => arg.startsWith('--'));
  if (unknownFlag) throw new Error(`unknown option: ${unknownFlag}`);

  const config = JSON.parse(await readFile(resolve(TOOL_DIR, 'docs-lint.config.json'), 'utf8')) as Config;
  const docs = await Promise.all(
    (await docFiles(paths, config.globs)).map(async (file) => {
      const rel = relative(REPO_ROOT, file);
      return { name: rel.startsWith('..') ? file : rel, text: await readFile(file, 'utf8') };
    }),
  );

  const blocks = noMermaid ? [] : docs.flatMap((doc) => extractMermaidBlocks(doc.text).map((b) => ({ ...b, doc })));
  const errors = await runPool(blocks, config.parallelism, (block) => renderError(block.source, config));
  let mermaidFailures = 0;
  blocks.forEach((block, i) => {
    if (errors[i] === null) return;
    mermaidFailures++;
    const firstLine = block.source.split('\n').find((line) => line.trim() !== '')?.trim() ?? '';
    console.log(`FAIL mermaid ${block.doc.name}:${block.startLine} block ${block.index} (${firstLine}): ${errors[i]}`);
  });

  const counts = { 'em-dash': 0, 'release wording': 0, warnings: 0 };
  for (const doc of docs) {
    for (const issue of lintDoc(doc.text, doc.name, config)) {
      console.log(`${issue.fails ? 'FAIL' : 'WARN'} ${issue.kind} ${doc.name}:${issue.line}: ${issue.message}`);
      if (!issue.fails) counts.warnings++;
      else if (issue.kind === 'em-dash') counts['em-dash']++;
      else counts['release wording']++;
    }
  }

  const failures = mermaidFailures + counts['em-dash'] + counts['release wording'];
  const mermaidPart = noMermaid ? 'mermaid skipped' : `${blocks.length} mermaid blocks`;
  console.log(
    `docs-lint: ${docs.length} files, ${mermaidPart}, ${failures} failures (${mermaidFailures} mermaid, ${counts['em-dash']} em-dash, ${counts['release wording']} release wording), ${counts.warnings} warnings`,
  );
  return failures > 0 ? 1 : 0;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === import.meta.filename) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err: unknown) => {
      console.error(`docs-lint: ${err instanceof Error ? err.message : String(err)}`);
      process.exitCode = 2;
    },
  );
}
