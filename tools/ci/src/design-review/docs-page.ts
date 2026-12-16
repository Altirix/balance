import { posix } from 'node:path';
import { pictureFolder, type DesignScreen } from '../design-map.js';

/**
 * The "Board vs app" page (docs/design/README.md): every screen of docs/design/screens.json with its
 * canvas board next to the app, light and dark. Pure, so the test can check the committed page
 * against the design map without a browser. `pnpm design:docs` writes it (docs.ts).
 */

export type Theme = 'light' | 'dark';

export interface DocsPageInput {
  screens: DesignScreen[];
  /** Board name to its picture's path under the boards folder (`light/mobile/Main.png`). */
  boards: ReadonlyMap<string, string>;
  /** Paths under the app folder of every app picture there (`light/mobile/balances.webp`). */
  shots: ReadonlySet<string>;
  /** Drift score of each pair, `<screen id>.<theme>` → percent (docs/design/app/scores.json). */
  scores: Readonly<Record<string, number>>;
  /** Accepted drift of the listed pairs (docs/design/drift.json). */
  accepted: Readonly<Record<string, { max: number; why: string }>>;
  /** Paths from the page's folder. */
  boardsPath: string;
  appPath: string;
  /** Width of each picture on the page, in CSS pixels. */
  width: number;
}

export const SHOT_EXT = 'webp';

/** An app picture's path under the app folder: <theme>/<mobile|desktop>/<id>.webp. */
export const shotName = (screen: Pick<DesignScreen, 'id' | 'wide'>, theme: Theme) =>
  `${pictureFolder(theme, screen.wide)}/${screen.id}.${SHOT_EXT}`;

/** Screens grouped by the first part of their id, in the order of the design map. */
function groups(screens: DesignScreen[]): Map<string, DesignScreen[]> {
  const out = new Map<string, DesignScreen[]>();
  for (const screen of screens) {
    const key = screen.id.split('-')[0] ?? screen.id;
    out.set(key, [...(out.get(key) ?? []), screen]);
  }
  return out;
}

const title = (key: string) => key.charAt(0).toUpperCase() + key.slice(1);

/** One cell: the picture, or a short line saying why there is none. */
function cell(path: string | undefined, alt: string, missing: string, width: number): string {
  return path === undefined
    ? `<td><em>${missing}</em></td>`
    : `<td><img src="${path}" width="${width}" alt="${alt}"></td>`;
}

/** The drift score of a pair and what is accepted for it. */
function driftCell(key: string, input: DocsPageInput): string {
  const score = input.scores[key];
  if (score === undefined) return '';
  const entry = input.accepted[key];
  return entry === undefined
    ? `${score}%`
    : `${score}%<br>accepted ${entry.max}%:<br><em>${entry.why}</em>`;
}

/** The pairs that drift most, worst first. */
function worst(input: DocsPageInput, count: number): string[] {
  return Object.entries(input.scores)
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .slice(0, count)
    .map(([key, score]) => {
      const id = key.slice(0, key.lastIndexOf('.'));
      return `| [${id}](#${id}) | ${key.slice(id.length + 1)} | ${score}% |`;
    });
}

function screenSection(screen: DesignScreen, input: DocsPageInput): string {
  const rows = (['light', 'dark'] as const).map((theme) => {
    const board = theme === 'dark' ? screen.boards.dark : screen.boards.light;
    const boardFile = board === undefined ? undefined : input.boards.get(board);
    const boardPath = boardFile === undefined ? undefined : posix.join(input.boardsPath, boardFile);
    const shot = shotName(screen, theme);
    const shotPath = input.shots.has(shot) ? posix.join(input.appPath, shot) : undefined;
    const boardMissing = board === undefined ? 'No board' : `No picture of ${board}`;
    return (
      `<tr><th>${title(theme)}</th>` +
      cell(boardPath, `Board ${board ?? ''}`.trim(), boardMissing, input.width) +
      cell(
        shotPath,
        `App, ${screen.id}, ${theme}`,
        `Not captured by spec 49${screen.uncaptured === undefined ? '' : `: ${screen.uncaptured}`}`,
        input.width,
      ) +
      `<td>${driftCell(`${screen.id}.${theme}`, input)}</td>` +
      '</tr>'
    );
  });
  const facts = [`Route \`${screen.route}\``];
  if (screen.state !== undefined) facts.push(screen.state);
  if (screen.boards.desktop !== undefined) facts.push(`desktop board ${screen.boards.desktop}`);
  return [
    `### ${screen.id}`,
    '',
    facts.join(' · '),
    '',
    '<table>',
    '<tr><th></th><th>Board</th><th>App</th><th>Drift</th></tr>',
    ...rows,
    '</table>',
  ].join('\n');
}

export function docsPage(input: DocsPageInput): string {
  const grouped = groups(input.screens);
  const contents = [...grouped].map(
    ([key, screens]) => `- [${title(key)}](#${key}) (${screens.length})`,
  );
  const sections = [...grouped].map(([key, screens]) =>
    [`## ${title(key)}`, '', ...screens.map((s) => `${screenSection(s, input)}\n`)].join('\n'),
  );
  return [
    '<!-- Written by `pnpm design:docs` from docs/design/screens.json. Do not edit by hand. -->',
    '',
    '# Board vs app',
    '',
    'Each screen of the app next to its board on the design canvas, in light and dark.',
    'The canvas is the source of truth: where the two differ, the app is the one to change.',
    'The boards are in `docs/design/boards` and the app pictures in `docs/design/app`, each sorted into `<theme>/<mobile|desktop>/`. The app pictures are taken by e2e spec 49.',
    'The common modules the screens are built from: [Shared parts](components.md).',
    '',
    '## Refresh this page',
    '',
    '```bash',
    'pnpm design:docs                       # take new app pictures, then write this page',
    'pnpm design:docs --shots <dir>         # use PNGs that spec 49 already wrote there',
    'pnpm design:docs --page-only           # only rewrite this page, after a design map change',
    '```',
    '',
    'An app picture is only replaced when it changed by more than a few pixels.',
    'A screen with no app picture is one that spec 49 does not reach yet.',
    'Settings are under `docs` in `docs/design/review.config.json`.',
    '',
    '## Most drift',
    '',
    'Drift is the share of the board where the app differs by more than a pixel, both showing',
    'the same data (`docs/design/fixture.json`). Accepted drift and its reasons: `docs/design/drift.json`.',
    '',
    '| Screen | Theme | Drift |',
    '| --- | --- | --- |',
    ...worst(input, 20),
    '',
    '## Screens',
    '',
    ...contents,
    '',
    ...sections,
  ]
    .join('\n')
    .replace(/\n+$/, '\n');
}
