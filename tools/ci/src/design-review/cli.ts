import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readJson } from '../config.js';
import { designBoards } from './boards.js';
import { loadReviewConfig, type ReviewConfig, type Theme } from './config.js';
import { designDocs } from './docs.js';
import { designDrift, designDriftFromLog } from './drift.js';
import { designParts } from './parts.js';
import { designReceipts } from './receipts.js';
import { composeSheets, designReview, type Notes, type Sheet } from './review.js';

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

type Values = ReturnType<typeof parseArgs<{ options: typeof OPTIONS }>>['values'];

/** A path typed on the command line: pnpm runs this in tools/ci, so read it from where pnpm started. */
const typed = (path: string) => resolve(process.env.INIT_CWD ?? process.cwd(), path);
const list = (value: string | undefined) =>
  (value ?? '')
    .split(',')
    .map((v) => v.trim())
    .filter((v) => v !== '');
const isTheme = (t: string): t is Theme => t === 'light' || t === 'dark';

/** A sheet file's own paths are relative to the file. */
function readSheets(file: string): Sheet[] {
  const read = readJson<Sheet | Sheet[]>(typed(file));
  const near = (path: string) => resolve(dirname(typed(file)), path);
  return [read].flat().map((sheet) => ({
    ...sheet,
    out: near(sheet.out),
    rows: sheet.rows.map((row) => ({
      ...row,
      panels: row.panels.map((p) => ({
        ...p,
        image: p.image === undefined ? undefined : near(p.image),
      })),
    })),
  }));
}

/** `pnpm design:<name>`, and `pnpm design:review` with no command. */
const COMMANDS: Record<string, (values: Values, config: ReviewConfig) => Promise<void> | void> = {
  docs: (values, config) =>
    designDocs(
      {
        shots: values.shots === undefined ? undefined : typed(values.shots),
        pageOnly: values['page-only'],
      },
      config,
    ),
  drift: ({ shots, log, accept }) => {
    if (shots === undefined && log === undefined) throw new Error(USAGE);
    const lines =
      log === undefined
        ? designDrift(typed(shots ?? ''), accept)
        : designDriftFromLog(log.map(typed), accept);
    for (const line of lines) console.log(line);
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
  review: async (values, config) => {
    const themes = list(values.themes);
    if (!themes.every(isTheme)) throw new Error('--themes: light, dark');
    await designReview(
      {
        base: values.base ?? config.base,
        themes: themes.length > 0 ? themes : config.themes,
        screens: list(values.screens),
        out: values.out === undefined ? config.outDir : typed(values.out),
        before: !values['no-before'],
        after: !values['reuse-after'],
        notes: values.notes === undefined ? {} : readJson<Notes>(typed(values.notes)),
      },
      config,
    );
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
  const [name = 'review', ...rest] = positionals;
  if (name === 'compose') {
    const sheets = rest.flatMap(readSheets);
    if (sheets.length === 0) throw new Error(USAGE);
    await composeSheets(sheets, config);
    for (const sheet of sheets) console.log(sheet.out);
    return;
  }
  const command = rest.length === 0 && name !== 'review' ? COMMANDS[name] : undefined;
  if (command === undefined && positionals.length > 0) throw new Error(USAGE);
  await (command ?? COMMANDS.review)?.(values, config);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
