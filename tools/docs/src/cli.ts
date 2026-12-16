/**
 * Checks Markdown docs: Mermaid blocks must render, prose must have no em dashes, and the
 * release wording rules hold (no claim the product cannot back up, privacy statement kept).
 *
 * Usage: pnpm --filter @balance/tools-docs lint:docs [--no-mermaid] [paths...]
 * With no paths, the globs from docs-lint.config.json (relative to the repo root) are used.
 * Exit code 1 when a Mermaid block fails to render, an em dash is found, or a wording rule fails.
 */
import { glob, readFile } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { extractMermaidBlocks } from './extract';
import { checkText, type TextIssue } from './text-check';
import { checkReleaseWording, type ReleaseWordingConfig } from './release-wording';
import { renderMermaid, runPool, type RenderResult } from './mermaid-check';

const TOOL_DIR = resolve(import.meta.dirname, '..');
const REPO_ROOT = resolve(TOOL_DIR, '../..');

interface LintConfig {
  maxSentenceWords: number;
  globs: string[];
  parallelism: number;
  puppeteerExecutablePath: string;
  mmdcPath: string;
  renderTimeoutMs: number;
  releaseWording: ReleaseWordingConfig;
}

interface MermaidJob {
  file: string;
  line: number;
  index: number;
  firstLine: string;
  source: string;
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

function displayPath(absolute: string): string {
  const rel = relative(REPO_ROOT, absolute);
  return rel.startsWith('..') ? absolute : rel;
}

function describeIssue(file: string, issue: TextIssue): string {
  const tag = issue.kind === 'em-dash' ? 'FAIL' : 'WARN';
  return `${tag} ${issue.kind} ${file}:${issue.line}: ${issue.message}`;
}

interface Doc {
  file: string;
  display: string;
  text: string;
}

function mermaidJobs(docs: readonly Doc[]): MermaidJob[] {
  const jobs: MermaidJob[] = [];
  for (const doc of docs) {
    for (const block of extractMermaidBlocks(doc.text)) {
      const firstLine = block.source.split('\n').find((line) => line.trim() !== '')?.trim() ?? '';
      jobs.push({
        file: doc.display,
        line: block.startLine,
        index: block.index,
        firstLine,
        source: block.source,
      });
    }
  }
  return jobs;
}

/** Prints each block that failed to render; returns how many failed. */
function reportMermaid(jobs: readonly MermaidJob[], renders: readonly RenderResult[]): number {
  let failures = 0;
  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i];
    const result = renders[i];
    if (!job || !result || result.ok) continue;
    failures++;
    console.log(
      `FAIL mermaid ${job.file}:${job.line} block ${job.index} (${job.firstLine}): ${result.error ?? 'render failed'}`,
    );
  }
  return failures;
}

/** Prints the text and release wording issues of one document; returns their counts. */
function reportText(
  doc: Doc,
  config: LintConfig,
): { emDashes: number; warnings: number; wording: number } {
  const { errors, warnings: warned } = checkText(doc.text, config.maxSentenceWords);
  for (const issue of [...errors, ...warned]) {
    console.log(describeIssue(doc.display, issue));
  }
  const wordingIssues = checkReleaseWording(doc.text, doc.display, config.releaseWording);
  for (const issue of wordingIssues) {
    console.log(`FAIL ${issue.kind} ${doc.display}:${issue.line}: ${issue.message}`);
  }
  return { emDashes: errors.length, warnings: warned.length, wording: wordingIssues.length };
}

async function main(argv: string[]): Promise<number> {
  const noMermaid = argv.includes('--no-mermaid');
  // pnpm forwards a literal "--" separator to the script; it is not a path.
  const paths = argv.filter((arg) => arg !== '--no-mermaid' && arg !== '--');
  const unknownFlag = paths.find((arg) => arg.startsWith('--'));
  if (unknownFlag) throw new Error(`unknown option: ${unknownFlag}`);

  const config = await loadConfig();
  const files = paths.length > 0 ? paths.map((p) => resolve(process.cwd(), p)) : await expandGlobs(config.globs);

  const docs = await Promise.all(
    files.map(async (file) => ({ file, display: displayPath(file), text: await readFile(file, 'utf8') })),
  );

  const jobs = noMermaid ? [] : mermaidJobs(docs);

  const renderOptions = {
    mmdcPath: config.mmdcPath,
    puppeteerExecutablePath: process.env['PUPPETEER_EXECUTABLE_PATH'] ?? config.puppeteerExecutablePath,
    timeoutMs: config.renderTimeoutMs,
  };
  const renders: RenderResult[] = await runPool(jobs, config.parallelism, (job) =>
    renderMermaid(job.source, renderOptions),
  );

  const mermaidFailures = reportMermaid(jobs, renders);
  let emDashes = 0;
  let warnings = 0;
  let wording = 0;
  for (const doc of docs) {
    const counts = reportText(doc, config);
    emDashes += counts.emDashes;
    warnings += counts.warnings;
    wording += counts.wording;
  }

  const failures = mermaidFailures + emDashes + wording;
  const mermaidPart = noMermaid ? 'mermaid skipped' : `${jobs.length} mermaid blocks`;
  console.log(
    `docs-lint: ${docs.length} files, ${mermaidPart}, ${failures} failures (${mermaidFailures} mermaid, ${emDashes} em-dash, ${wording} release wording), ${warnings} warnings`,
  );
  return failures > 0 ? 1 : 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    console.error(`docs-lint: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 2;
  },
);
