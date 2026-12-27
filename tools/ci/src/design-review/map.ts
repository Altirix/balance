import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readJson, REPO_ROOT } from '../config.js';
import { DESIGN_DIR, type Theme } from './config.js';

/**
 * The design map (docs/design/screens.json) pairs every route of the web app with its board on the
 * design canvas, or lists it as a gap. CI fails when a route is in neither list, so a new screen
 * cannot be built without a decision on its design.
 */

/** One thing a board shows, found in the app by role and name, or by visible text. */
export interface DesignElement {
  role?: string;
  /** Exact, or a regular expression written as "/source/flags" (also `text`). */
  name?: string;
  level?: number;
  text?: string;
  /** How the app still differs: spec 49 reports the element instead of failing. */
  drift?: string;
}

export interface DesignScreen {
  id: string;
  route: string;
  /** The state of the route that the board shows, when it is not the usual one. */
  state?: string;
  boards: { light: string; dark?: string; desktop?: string };
  /** Taken in a desktop window (the desktop boards' size) instead of a phone. */
  wide?: boolean;
  note?: string;
  /** Why spec 49 does not take this screen yet. Every other screen must be reached. */
  uncaptured?: string;
  /** Selectors of parts that change on every run, painted grey on both sides before scoring. */
  mask?: string[];
  elements?: DesignElement[];
}

export interface DesignMap {
  screens: DesignScreen[];
  /** `ask`: the board to add to the canvas before this route changes. */
  gaps: { route: string; ask: string }[];
}

export const BOARDS_DIR = join(DESIGN_DIR, 'boards');
export const PICTURE_FOLDERS = ['light/mobile', 'light/desktop', 'dark/mobile', 'dark/desktop'];

export const pictureFolder = (theme: Theme, wide: boolean | undefined) =>
  `${theme}/${wide === true ? 'desktop' : 'mobile'}`;

/** The picture of board `name`: in a sorted folder of `root`, or loose in it (outside the repo). */
export function boardFile(name: string, root = BOARDS_DIR): string | undefined {
  return [...PICTURE_FOLDERS.map((f) => join(root, f)), root]
    .map((dir) => join(dir, `${name}.png`))
    .find((path) => existsSync(path));
}

export interface Viewport {
  width: number;
  height: number;
}

/**
 * docs/design/fixture.json: spec 49 seeds the app with it and the boards are drawn with it, so a
 * board and its app picture show the same data. Each part is described by its `$comment` there.
 */
export interface DesignFixture {
  clock: string;
  timezone: string;
  viewports: { phone: Viewport; desktop: Viewport };
  group: { name: string; currency: string; you: string; others: string[]; secondPhone: string };
  expenses: { title: string; amount: string; paidBy: string }[];
  /** Member name to what they say about the first expense. */
  comments: Record<string, string>;
  laterMembers: { name: string; movedInDaysAgo?: number }[];
  paymentDetails: Record<
    string,
    { kind: string; value: string; called?: string; useFor?: string }[]
  >;
  importFile: { path: string; rates: Record<string, string> };
  importRepeatsFile: { path: string };
  offlineExpense: { title: string; amount: string; paidBy: string };
  newcomer: string;
  /** The group's own item names: receipt name, readable name (board ItemNames). */
  itemNames: [string, string][];
  receipts: Record<'desk' | 'phone' | 'groceries' | 'names', { photos: ReceiptRow[][] }>;
  /** The groups of one phone, for the total on the start page. */
  severalGroups: { name: string; you: string; others: string[]; expenses: DesignExpense[] }[];
  aloneGroup: { name: string; you: string };
  balancesGroup: {
    name: string;
    you: string;
    others: string[];
    owed: DesignExpense[];
    square: DesignExpense[];
    settled: { from: string; to: string; amount: string }[];
  };
  energyBill: {
    file: string;
    supplier: string;
    title: string;
    period: string;
    lines: [string, string][];
    total: string;
    paid: { on: string; amount: string };
    foot: string[];
    pages: number;
    fix: { line: string; amount: string };
  };
  openReceipt: {
    title: string;
    paidBy: string;
    lines: { name: string; price: string }[];
    items: Record<string, string[]>;
    shared: string;
  };
  stressGroup: { name: string; you: string; others: string[]; expenses: DesignExpense[] };
  upcomingGroup: {
    name: string;
    you: string;
    others: string[];
    expenses: DesignExpense[];
    upcoming: { title: string; amount: string; date: string };
    daily: { title: string; amount: string };
  };
  bigGroup: { name: string; you: string; others: string[]; search: string };
  categoryNames: { parent: string; names: string[] };
  billsGroup: {
    name: string;
    you: string;
    others: string[];
    since: string;
    firstTick: string;
    bills: DesignBill[];
  };
}

export interface DesignExpense {
  title: string;
  amount: string;
  paidBy: string;
  shares?: Record<string, string>;
}

export interface DesignBill {
  title: string;
  amount: string;
  /** `YYYY-MM-DD`. */
  first: string;
  steps?: { from: string; amount: string }[];
  varies?: boolean;
  /** The real bill put in on a run, by its run date. */
  realBills?: Record<string, string>;
}

/** One line of a drawn receipt: the text on the left and the price on the right. */
export type ReceiptRow = [string, string];

export const loadDesignFixture = (path = join(DESIGN_DIR, 'fixture.json')) =>
  readJson<DesignFixture>(path);
export const loadDesignMap = (path = join(DESIGN_DIR, 'screens.json')) => readJson<DesignMap>(path);

export const RECEIPTS_DIR = join(DESIGN_DIR, 'receipts');
export const RECEIPTS_INDEX = join(RECEIPTS_DIR, 'receipts.json');

export const receiptPictures = (name: string, photos: number) =>
  Array.from({ length: photos }, (_, i) => join(RECEIPTS_DIR, `${name}-${i + 1}.png`));

/** The fixture's receipts by name (its `$comment` left out). */
export const fixtureReceipts = (fixture: DesignFixture) =>
  Object.entries(fixture.receipts).filter(([name]) => !name.startsWith('$'));

/** What receipts.json keeps for a picture: a hash of the rows it was drawn from. */
export const receiptRowsHash = (rows: readonly ReceiptRow[]) =>
  createHash('sha256').update(JSON.stringify(rows)).digest('hex').slice(0, 16);

export const fixtureFile = (path: string) => resolve(REPO_ROOT, path);

/** `YYYY-MM-DD` of `n` days before the fixture's clock, in its time zone. */
export function fixtureDaysAgo(fixture: DesignFixture, n: number): string {
  const day = new Date(Date.parse(fixture.clock) - n * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: fixture.timezone }).format(day);
}

/** "/source/flags" becomes a RegExp; anything else stays an exact string. */
export function matcher(value: string): string | RegExp {
  const match = /^\/(.+)\/([a-z]*)$/.exec(value);
  return match ? new RegExp(match[1] ?? '', match[2]) : value;
}

const WEB_SRC = resolve(REPO_ROOT, 'apps/web/src');

function constantsIn(dir: string, found = new Map<string, string>()): Map<string, string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) constantsIn(path, found);
    else if (/\.tsx?$/.test(entry.name)) {
      for (const m of readFileSync(path, 'utf8').matchAll(/export const (\w+) = '([^']*)'/g)) {
        found.set(m[1] ?? '', m[2] ?? '');
      }
    }
  }
  return found;
}

/** Every `path` of the router, with route constants resolved. A redirect shows no screen. */
export function appRoutes(
  source = readFileSync(join(WEB_SRC, 'app/routes.tsx'), 'utf8'),
): string[] {
  let constants: Map<string, string> | undefined;
  const pattern = /\bpath:\s*(?:'([^']*)'|([A-Z_][A-Z0-9_]*))(,\s*element:\s*<Navigate\b)?/g;
  return [...source.matchAll(pattern)].flatMap(([, literal, name, redirect]) => {
    if (redirect !== undefined) return [];
    if (literal !== undefined) return [literal];
    constants ??= constantsIn(WEB_SRC);
    const value = constants.get(name ?? '');
    if (value === undefined) throw new Error(`route constant ${name} has no string value`);
    return [value];
  });
}

/** Everything wrong with the map, as sentences. Empty when the map is complete. */
export function designMapProblems(
  map: DesignMap,
  routes: string[],
  boardExists = (name: string) => boardFile(name) !== undefined,
): string[] {
  const mapped = new Set(map.screens.map((s) => s.route));
  const problems: string[] = [];
  const gaps = new Set<string>();
  for (const { route, ask } of map.gaps) {
    if (gaps.has(route)) problems.push(`${route} is listed as a gap twice`);
    if (mapped.has(route)) problems.push(`${route} has a board and is still listed as a gap`);
    if (ask.trim() === '') problems.push(`${route}: a gap must say which board it needs`);
    gaps.add(route);
  }
  const listed = new Set([...mapped, ...gaps]);
  for (const route of routes.filter((r) => !listed.has(r)))
    problems.push(
      `${route} has no design board. Add the board to the design canvas first, then pair it in docs/design/screens.json`,
    );
  for (const route of [...listed].filter((r) => !routes.includes(r)))
    problems.push(`${route} is in docs/design/screens.json but not in the app`);
  const ids = new Set<string>();
  for (const screen of map.screens) {
    if (ids.has(screen.id)) problems.push(`screen id ${screen.id} is used twice`);
    ids.add(screen.id);
    if (!boardExists(screen.boards.light))
      problems.push(
        `${screen.id}: no picture of board ${screen.boards.light} in docs/design/boards`,
      );
    for (const e of screen.elements ?? [])
      if ((e.role === undefined) === (e.text === undefined))
        problems.push(
          `${screen.id}: an element needs a role or a text, not both (${JSON.stringify(e)})`,
        );
  }
  return problems;
}
