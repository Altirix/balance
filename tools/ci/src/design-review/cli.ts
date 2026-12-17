import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { designBoards } from './boards.js';
import { composeSheets, type Sheet } from './compose.js';
import { fromRoot, loadReviewConfig, type ReviewConfig } from './config.js';
import { designDocs } from './docs.js';
import { designDrift, designDriftFromLog } from './drift.js';
import { designParts } from './parts.js';
import { designReceipts } from './receipts.js';
import { designReview, type Notes } from './run.js';

const USAGE = `usage:
  pnpm design:review [--screens a,b] [--themes light,dark] [--base <ref>] [--notes <file>]
                     [--out <dir>] [--no-before] [--reuse-after]
      Before (base) | After (this checkout) | Board sheets for the design screens.
  pnpm design:review compose <sheet.json> [...]
      Any sheet: rows of labelled pictures, outlines by pixel comparison or by hand.
  pnpm design:docs [--shots <dir>] [--page-only]
      The Board vs app page (docs/design/README.md), with new app pictures, those in <dir>,
      or (--page-only) the committed ones.
  pnpm design:drift --shots <dir> | --log <file> [--log <file>] [--accept]
      Drift scores of every app picture against its board (spec 49 writes <dir>/scores.json;
      the CI e2e job logs carry them too, pass both halves), worst first; --accept writes
      failing ones into docs/design/drift.json for review. CI is the gate: accept from its logs.
  pnpm design:parts [--page-only]
      The shared parts page (docs/design/components.md): pictures and spacing of every part from
      the parts gallery (apps/web/parts.html), or (--page-only) the committed ones.
  pnpm design:boards [--check] [--boards a,b]
      Draws every board of docs/design/canvas into its picture in docs/design/boards; --check
      fails on a stale or missing picture, a board of the wrong size, a light board with no dark
      one, or a picture with no board.
  pnpm design:receipts
      Draws the fixture's receipts (docs/design/fixture.json) as the PNGs in docs/design/receipts
      that spec 49 scans and the scan boards show. Run it after changing a receipt's rows.
Settings: docs/design/review.config.json. More: docs/design/design-map.md.`;

const OPTIONS = {
  screens: { type: 'string' },
  themes: { type: 'string' },
  base: { type: 'string' },
  notes: { type: 'string' },
  out: { type: 'string' },
  shots: { type: 'string' },
  log: { type: 'string', multiple: true },
  'page-only': { type: 'boolean', default: false },
  accept: { type: 'boolean', default: false },
  check: { type: 'boolean', default: false },
  boards: { type: 'string' },
  'no-before': { type: 'boolean', default: false },
  'reuse-after': { type: 'boolean', default: false },
  help: { type: 'boolean', default: false },
} as const;

/** A path typed on the command line: pnpm runs this in tools/ci, so read it from where pnpm started. */
const typed = (path: string) => resolve(process.env.INIT_CWD ?? process.cwd(), path);

/** A sheet file's own paths are relative to the file. */
function readSheets(file: string): Sheet[] {
  const read = JSON.parse(readFileSync(typed(file), 'utf8')) as Sheet | Sheet[];
  const near = (path: string) => resolve(dirname(typed(file)), path);
  return (Array.isArray(read) ? read : [read]).map((sheet) => ({
    ...sheet,
    out: near(sheet.out),
    rows: sheet.rows.map((row) => ({
      ...row,
      panels: row.panels.map((panel) => ({
        ...panel,
        image: panel.image === undefined ? undefined : near(panel.image),
      })),
    })),
  }));
}

const list = (value: string | undefined) =>
  (value ?? '')
    .split(',')
    .map((v) => v.trim())
    .filter((v) => v !== '');

/** `pnpm design:drift`. */
function drift(shots: string | undefined, logs: string[] | undefined, accept: boolean): void {
  if (shots === undefined && logs === undefined) throw new Error(USAGE);
  const lines =
    logs === undefined
      ? designDrift(typed(shots ?? ''), accept)
      : designDriftFromLog(logs.map(typed), accept);
  for (const line of lines) console.log(line);
}

type Values = ReturnType<typeof parseArgs<{ options: typeof OPTIONS }>>['values'];

/** The commands that take only options: `pnpm design:<name>`. */
const COMMANDS: Record<string, (values: Values, config: ReviewConfig) => Promise<void> | void> = {
  docs: async (values, config) => {
    await designDocs(
      {
        shots: values.shots === undefined ? undefined : typed(values.shots),
        pageOnly: values['page-only'],
      },
      config,
    );
  },
  drift: (values) => {
    drift(values.shots, values.log, values.accept);
  },
  boards: async (values, config) => {
    const { lines, ok } = await designBoards(
      { check: values.check, only: list(values.boards) },
      config,
    );
    for (const line of lines) console.log(line);
    if (!ok) process.exitCode = 1;
  },
  receipts: async () => {
    for (const file of await designReceipts()) console.log(file);
  },
  parts: async (values, config) => {
    console.log(await designParts({ pageOnly: values['page-only'] }, config));
  },
};

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: OPTIONS,
    allowPositionals: true,
    strict: true,
  });
  if (values.help) {
    console.log(USAGE);
    return;
  }
  const config = loadReviewConfig();
  if (positionals[0] === 'compose') {
    const sheets = positionals.slice(1).flatMap(readSheets);
    if (sheets.length === 0) throw new Error(USAGE);
    await composeSheets(sheets, config);
    for (const sheet of sheets) console.log(sheet.out);
    return;
  }
  const command = positionals.length === 1 ? COMMANDS[positionals[0] ?? ''] : undefined;
  if (command !== undefined) {
    await command(values, config);
    return;
  }
  if (positionals.length > 0) throw new Error(USAGE);
  const themes = list(values.themes);
  if (themes.some((t) => t !== 'light' && t !== 'dark')) throw new Error('--themes: light, dark');
  await designReview(
    {
      base: values.base ?? config.base,
      themes: themes.length > 0 ? (themes as ('light' | 'dark')[]) : config.themes,
      screens: list(values.screens),
      out: values.out === undefined ? fromRoot(config.outDir) : typed(values.out),
      before: !values['no-before'],
      after: !values['reuse-after'],
      notes:
        values.notes === undefined
          ? {}
          : (JSON.parse(readFileSync(typed(values.notes), 'utf8')) as Notes),
    },
    config,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
