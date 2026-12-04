/**
 * Renders a Mermaid source with the mmdc binary to check that it parses.
 */
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface RenderOptions {
  /** Absolute path to the mmdc binary. */
  mmdcPath: string;
  /** Chromium executable that puppeteer should launch. */
  puppeteerExecutablePath: string;
  timeoutMs: number;
}

export interface RenderResult {
  ok: boolean;
  /** First error line from mmdc output when ok is false. */
  error?: string;
}

interface ProcessOutput {
  code: number;
  output: string;
}

function runProcess(command: string, args: string[], timeoutMs: number): Promise<ProcessOutput> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      output += `\ntimed out after ${timeoutMs} ms`;
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')));
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: -1, output: `${output}\n${err.message}` });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, output });
    });
  });
}

/** The first line that mentions an error, else the first non-empty line. */
export function firstErrorLine(output: string): string {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
  return lines.find((line) => /error/i.test(line)) ?? lines[0] ?? 'mmdc exited with a non-zero status';
}

export async function renderMermaid(source: string, options: RenderOptions): Promise<RenderResult> {
  const dir = await mkdtemp(join(tmpdir(), 'docs-lint-'));
  try {
    const input = join(dir, 'diagram.mmd');
    const output = join(dir, 'diagram.svg');
    const puppeteerConfig = join(dir, 'puppeteer.json');
    await writeFile(input, `${source}\n`, 'utf8');
    await writeFile(
      puppeteerConfig,
      JSON.stringify({ executablePath: options.puppeteerExecutablePath, args: ['--no-sandbox'] }),
      'utf8',
    );

    const result = await runProcess(
      options.mmdcPath,
      ['-i', input, '-o', output, '-p', puppeteerConfig],
      options.timeoutMs,
    );
    if (result.code === 0) return { ok: true };
    return { ok: false, error: firstErrorLine(result.output) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Runs worker over items with at most `limit` in flight. Results keep the input order. */
export async function runPool<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index] as T);
    }
  });
  await Promise.all(lanes);
  return results;
}
