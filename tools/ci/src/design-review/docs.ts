import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix, relative } from 'node:path';
import { readJson, REPO_ROOT } from '../config.js';
import { THEMES, type ReviewConfig, type Theme } from './config.js';
import { driftKey, loadDriftList } from './drift.js';
import {
  BOARDS_DIR,
  PICTURE_FOLDERS,
  loadDesignMap,
  pictureFolder,
  type DesignScreen,
} from './map.js';
import {
  encoderPage,
  picturesIn,
  readIfThere,
  reportPictures,
  store,
  withBrowser,
} from './pictures.js';
import { takeShots } from './review.js';

/**
 * The "Board vs app" page (docs/design/README.md): every screen of the design map with its board
 * next to the app, light and dark, and the drift of each pair.
 */

export interface DocsPageInput {
  screens: DesignScreen[];
  /** Board name to its picture's path under the boards folder (`light/mobile/Main.png`). */
  boards: ReadonlyMap<string, string>;
  /** Paths under the app folder of every app picture there (`light/mobile/balances.webp`). */
  shots: ReadonlySet<string>;
  scores: Readonly<Record<string, number>>;
  accepted: Readonly<Record<string, { max: number; why: string }>>;
  /** Paths from the page's folder. */
  boardsPath: string;
  appPath: string;
  width: number;
}

const SHOT_EXT = 'webp';
const SCORES_FILE = 'scores.json';

const shotName = (screen: DesignScreen, theme: Theme) =>
  `${pictureFolder(theme, screen.wide)}/${screen.id}.${SHOT_EXT}`;
const title = (key: string) => key.charAt(0).toUpperCase() + key.slice(1);
const cell = (path: string | undefined, alt: string, missing: string, width: number) =>
  path === undefined
    ? `<td><em>${missing}</em></td>`
    : `<td><img src="${path}" width="${width}" alt="${alt}"></td>`;

function driftCell(key: string, input: DocsPageInput): string {
  const score = input.scores[key];
  const entry = input.accepted[key];
  if (score === undefined) return '';
  return entry === undefined
    ? `${score}%`
    : `${score}%<br>accepted ${entry.max}%:<br><em>${entry.why}</em>`;
}

function screenSection(screen: DesignScreen, input: DocsPageInput): string {
  const rows = THEMES.map((theme) => {
    const board = theme === 'dark' ? screen.boards.dark : screen.boards.light;
    const boardFile = board === undefined ? undefined : input.boards.get(board);
    const shot = shotName(screen, theme);
    const uncaptured = screen.uncaptured === undefined ? '' : `: ${screen.uncaptured}`;
    return (
      `<tr><th>${title(theme)}</th>` +
      cell(
        boardFile && posix.join(input.boardsPath, boardFile),
        `Board ${board ?? ''}`.trim(),
        board === undefined ? 'No board' : `No picture of ${board}`,
        input.width,
      ) +
      cell(
        input.shots.has(shot) ? posix.join(input.appPath, shot) : undefined,
        `App, ${screen.id}, ${theme}`,
        `Not captured by spec 49${uncaptured}`,
        input.width,
      ) +
      `<td>${driftCell(driftKey(screen.id, theme), input)}</td></tr>`
    );
  });
  const facts = [`Route \`${screen.route}\``, screen.state];
  if (screen.boards.desktop !== undefined) facts.push(`desktop board ${screen.boards.desktop}`);
  return [
    `### ${screen.id}`,
    '',
    facts.filter((f) => f !== undefined).join(' · '),
    '',
    '<table>',
    '<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>',
    ...rows,
    '</table>',
  ].join('\n');
}

const PAGE_HEAD = `<!-- Written by \`pnpm design:docs\` from docs/design/screens.json. Do not edit by hand. -->

# Board vs app

Each screen of the app next to its board on the design canvas, in light and dark.
The canvas is the source of truth: where the two differ, the app is the one to change.
The boards are in \`docs/design/boards\` and the app pictures in \`docs/design/app\`, each sorted into \`<theme>/<mobile|desktop>/\`. The app pictures are taken by e2e spec 49.
The common modules the screens are built from: [Shared parts](components.md).

## Refresh this page

\`\`\`bash
pnpm design:docs                       # take new app pictures, then write this page
pnpm design:docs --shots <dir>         # use PNGs that spec 49 already wrote there
pnpm design:docs --page-only           # only rewrite this page, after a design map change
\`\`\`

An app picture is only replaced when it changed by more than a few pixels.
A screen with no app picture is one that spec 49 does not reach yet.
Settings are under \`docs\` in \`docs/design/review.config.json\`.

## Most drift

Drift is the share of the board where the app differs by more than a pixel, both showing
the same data (\`docs/design/fixture.json\`). Accepted drift and its reasons: \`docs/design/drift.json\`.

| Screen | Theme | Drift |
| --- | --- | --- |`;

export function docsPage(input: DocsPageInput): string {
  const groups = new Map<string, DesignScreen[]>();
  for (const s of input.screens) {
    const key = s.id.split('-')[0] ?? s.id;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const worst = Object.entries(input.scores)
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .slice(0, 20)
    .map(([key, score]) => {
      const id = key.slice(0, key.lastIndexOf('.'));
      return `| [${id}](#${id}) | ${key.slice(id.length + 1)} | ${score}% |`;
    });
  return [
    PAGE_HEAD,
    ...worst,
    '',
    '## Screens',
    '',
    ...[...groups].map(([key, screens]) => `- [${title(key)}](#${key}) (${screens.length})`),
    '',
    ...[...groups].map(([key, screens]) =>
      [`## ${title(key)}`, '', ...screens.map((s) => `${screenSection(s, input)}\n`)].join('\n'),
    ),
  ]
    .join('\n')
    .replace(/\n+$/, '\n');
}

const readScores = (dir: string): Record<string, number> =>
  existsSync(join(dir, SCORES_FILE)) ? readJson(join(dir, SCORES_FILE)) : {};

/** The page as it should read for the design map, the boards and the committed app pictures. */
export function expectedDocsPage(config: ReviewConfig): string {
  const { appDir, page, width } = config.docs;
  const boards = picturesIn(BOARDS_DIR, 'png').map((p) => [posix.basename(p, '.png'), p] as const);
  return docsPage({
    screens: loadDesignMap().screens,
    boards: new Map(boards),
    shots: new Set(picturesIn(appDir, SHOT_EXT)),
    scores: readScores(appDir),
    accepted: loadDriftList().accepted,
    boardsPath: relative(dirname(page), BOARDS_DIR),
    appPath: relative(dirname(page), appDir),
    width,
  });
}

/**
 * `pnpm design:docs [--shots <dir>] [--page-only]`: spec 49 takes every screen it reaches (or
 * `--shots` names where it did), the pictures are stored as WebP in docs/design/app with their
 * drift scores, then the page is written.
 */
export async function designDocs(
  options: { shots?: string; pageOnly?: boolean },
  config: ReviewConfig,
): Promise<void> {
  const { page, appDir, maxAppBytes } = config.docs;
  if (options.pageOnly === true) {
    writeFileSync(page, expectedDocsPage(config));
    return;
  }
  const shots = options.shots ?? join(tmpdir(), 'balance-design-docs');
  if (options.shots === undefined) takeShots(REPO_ROOT, shots, THEMES, config);
  if (!existsSync(shots)) throw new Error(`no pictures in ${shots}`);
  const { screens } = loadDesignMap();
  const taken = readScores(shots);
  const scores = readScores(appDir);
  for (const folder of PICTURE_FOLDERS) mkdirSync(join(appDir, folder), { recursive: true });
  const count = { new: 0, unchanged: 0 };
  await withBrowser(async (browser) => {
    const encoder = await encoderPage(browser);
    for (const screen of screens)
      for (const theme of THEMES) {
        const png = readIfThere(join(shots, `${screen.id}.${theme}.png`));
        if (png === undefined) continue;
        const isNew = await store(encoder, png, join(appDir, shotName(screen, theme)), config);
        count[isNew ? 'new' : 'unchanged']++;
        // A new score replaces the old one with its picture, so the number fits the picture.
        const key = driftKey(screen.id, theme);
        if (taken[key] !== undefined && (isNew || scores[key] === undefined))
          scores[key] = taken[key];
      }
  });
  // A screen that left the design map takes its pictures and scores with it.
  const wanted = new Set(screens.flatMap((s) => THEMES.map((t) => shotName(s, t))));
  for (const file of picturesIn(appDir, SHOT_EXT))
    if (!wanted.has(file)) rmSync(join(appDir, file));
  const keys = new Set(screens.flatMap((s) => THEMES.map((t) => driftKey(s.id, t))));
  const kept = Object.entries(scores)
    .filter(([key]) => keys.has(key))
    .sort(([a], [b]) => a.localeCompare(b));
  writeFileSync(
    join(appDir, SCORES_FILE),
    `${JSON.stringify(Object.fromEntries(kept), null, 2)}\n`,
  );
  writeFileSync(page, expectedDocsPage(config));
  const files = picturesIn(appDir, SHOT_EXT);
  const counts = `${files.length} app pictures (${count.new} new, ${count.unchanged} unchanged)`;
  reportPictures(page, appDir, files, counts, {
    max: maxAppBytes,
    key: 'docs.maxAppBytes',
    digits: 1,
    what: 'app pictures',
  });
}
