/**
 * Checks Markdown docs: Mermaid blocks must render, prose must have no em dashes, and the
 * release wording rules hold (no claim the product cannot back up, privacy statement kept).
 *
 * Usage: pnpm --filter @balance/tools-docs lint:docs [--no-mermaid] [paths...]
 * With no paths, the globs from docs-lint.config.json (relative to the repo root) are used.
 * Exit code 1 when a Mermaid block fails to render, an em dash is found, or a wording rule fails.
 */
import { readFile, readdir } from 'node:fs/promises';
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
  const raw: unknown = JSON.parse(await readFile(resolve(TOOL_DIR, 'docs-lint.config.json'), 'utf8'));
  const c = raw as Partial<Record<keyof LintConfig, unknown>>;
  const isPositiveInt = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;
  const isStringArray = (v: unknown): v is string[] =>
    Array.isArray(v) && v.every((item) => typeof item === 'string');

  if (!isPositiveInt(c.maxSentenceWords)) throw new Error('config: maxSentenceWords must be a positive integer');
  if (!isStringArray(c.globs)) throw new Error('config: globs must be an array of strings');
  if (!isPositiveInt(c.parallelism)) throw new Error('config: parallelism must be a positive integer');
  if (typeof c.puppeteerExecutablePath !== 'string') throw new Error('config: puppeteerExecutablePath must be a string');
  if (typeof c.mmdcPath !== 'string') throw new Error('config: mmdcPath must be a string');
  if (!isPositiveInt(c.renderTimeoutMs)) throw new Error('config: renderTimeoutMs must be a positive integer');

  const w = (c as { releaseWording?: Partial<ReleaseWordingConfig> }).releaseWording;
  if (!w || !Array.isArray(w.banned) || !Array.isArray(w.required)) {
    throw new Error('config: releaseWording needs the arrays banned and required');
  }

  return {
    releaseWording: { banned: w.banned, required: w.required },
    maxSentenceWords: c.maxSentenceWords,
    globs: c.globs,
    parallelism: c.parallelism,
    puppeteerExecutablePath: c.puppeteerExecutablePath,
    mmdcPath: resolve(TOOL_DIR, c.mmdcPath),
    renderTimeoutMs: c.renderTimeoutMs,
  };
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Expands the configured globs against the repo root. Supports a literal path, or a
 * single '*' wildcard inside the file name of a literal directory (e.g. "docs/*.md").
 */
async function expandGlobs(globs: string[]): Promise<string[]> {
  const files = new Set<string>();
  for (const pattern of globs) {
    if (!pattern.includes('*')) {
      files.add(resolve(REPO_ROOT, pattern));
      continue;
    }
    const slash = pattern.lastIndexOf('/');
    const dirPart = slash >= 0 ? pattern.slice(0, slash) : '';
    const filePart = pattern.slice(slash + 1);
    if (dirPart.includes('*')) throw new Error(`config: wildcard in directory part is not supported: ${pattern}`);
    const matcher = new RegExp(`^${filePart.split('*').map(escapeRegex).join('[^/]*')}$`);
    const entries = await readdir(resolve(REPO_ROOT, dirPart), { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile() && matcher.test(entry.name)) files.add(resolve(REPO_ROOT, dirPart, entry.name));
    }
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
