import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { REPO_ROOT } from './config.js';

/**
 * The design map (docs/design/screens.json) pairs every route of the web app with its board on the
 * design canvas, or lists it as a gap: a screen that has no board yet. CI fails when a route is
 * in neither list, so a new screen cannot be built without a decision on its design.
 */

/** One thing a board shows, found in the app by role and name, or by visible text. */
export interface DesignElement {
  role?: string;
  /** Exact accessible name, or a regular expression written as "/source/flags". */
  name?: string;
  level?: number;
  /** Visible text, exact or "/source/flags". */
  text?: string;
  /**
   * Set when the app does not match the board yet: how it differs. The e2e check reports the
   * element instead of failing, and asks for this note to go once the app shows it.
   */
  drift?: string;
}

export interface DesignScreen {
  id: string;
  route: string;
  /** The state of the route that the board shows, when it is not the usual one. */
  state?: string;
  /** Board names on the canvas. Each names a picture in docs/design/boards (see `boardFile`). */
  boards: { light: string; dark?: string; desktop?: string };
  /** Taken in a desktop window (1280 × 1080, the desktop boards' size) instead of a phone. */
  wide?: boolean;
  note?: string;
  /** Why spec 49 does not take this screen yet. Every other screen must be reached. */
  uncaptured?: string;
  /**
   * Playwright selectors of parts that change on every run (a time the server stamps, a one-time
   * code). Spec 49 paints their boxes the same grey in the app picture and the board before it
   * scores them, so the drift score stays the same from run to run and from day to day.
   */
  mask?: string[];
  elements?: DesignElement[];
}

interface DesignGap {
  route: string;
  /** The board to add to the canvas before this screen changes. */
  ask: string;
}

export interface DesignMap {
  screens: DesignScreen[];
  gaps: DesignGap[];
}

const DESIGN_DIR = resolve(REPO_ROOT, 'docs/design');
const DESIGN_MAP_PATH = join(DESIGN_DIR, 'screens.json');
/** Board pictures: docs/design/boards/<theme>/<mobile|desktop>/<Board>.png. */
export const BOARDS_DIR = resolve(REPO_ROOT, 'docs/design/boards');

/** The folders that board and app pictures are sorted into, by theme then by window. */
export const PICTURE_FOLDERS = [
  'light/mobile',
  'light/desktop',
  'dark/mobile',
  'dark/desktop',
] as const;

/** The folder of a picture: its theme, then mobile, or desktop for a wide screen. */
export function pictureFolder(theme: 'light' | 'dark', wide: boolean | undefined): string {
  return `${theme}/${wide === true ? 'desktop' : 'mobile'}`;
}

/**
 * The picture of board `name` in `root`: in one of its sorted folders, or loose in `root` itself
 * (extra board folders outside the repo are flat). Undefined when there is none.
 */
export function boardFile(name: string, root = BOARDS_DIR): string | undefined {
  return [...PICTURE_FOLDERS.map((f) => join(root, f)), root]
    .map((dir) => join(dir, `${name}.png`))
    .find((path) => existsSync(path));
}

/** A window size, in CSS pixels. */
export interface Viewport {
  width: number;
  height: number;
}

/**
 * The shared data of docs/design/fixture.json: spec 49 seeds the app with it and the canvas boards are
 * drawn with it, so a board and its app picture show the same group, people, amounts and dates.
 */
export interface DesignFixture {
  /** The time every device's clock is frozen at (ISO, UTC). */
  clock: string;
  timezone: string;
  /** Window sizes of the phone and desktop boards; app pictures are taken at the same size. */
  viewports: { phone: Viewport; desktop: Viewport };
  group: { name: string; currency: string; you: string; others: string[]; secondPhone: string };
  expenses: { title: string; amount: string; paidBy: string }[];
  /** Members added later, for the states that need a bigger group or one who moved in earlier. */
  laterMembers: { name: string; movedInDaysAgo?: number }[];
  /**
   * Payment details a member saves on their own phone (the Pay screen shows them), by name. A UK
   * bank account's value is the text a bank app shares, pasted in; `called` is its nickname and
   * `useFor` the category it is for.
   */
  paymentDetails: Record<
    string,
    { kind: string; value: string; called?: string; useFor?: string }[]
  >;
  /** The file the "Import from another app" boards read (path from the repository root), and the rates typed for it. */
  importFile: { path: string; rates: Record<string, string> };
  /** A Settle Up file with monthly rows, for the repeat bills step of the import. */
  importRepeatsFile: { path: string };
  /** An expense added while the phone is offline, so the header shows it waiting to sync. */
  offlineExpense: { title: string; amount: string; paidBy: string };
  /** A name not in the group, typed on "Who are you?" to add yourself. */
  newcomer: string;
  /**
   * Receipts drawn as photos (rows of left and right text) and read by the real on-device reader:
   * `desk` for the desktop scan boards, `phone` (two overlapping photos) for the phone list.
   */
  receipts: Record<'desk' | 'phone' | 'groceries', { photos: ReceiptRow[][] }>;
  /** A group of one, for the empty and alone boards, on a phone of its own. */
  aloneGroup: { name: string; you: string };
  /**
   * A group for the Balances states, on a phone of its own: empty, then `owed` (you are owed),
   * then `square` (you are square, others not), then the `settled` payments (everyone square).
   */
  balancesGroup: {
    name: string;
    you: string;
    others: string[];
    owed: DesignExpense[];
    square: DesignExpense[];
    settled: { from: string; to: string; amount: string }[];
  };
  /**
   * A supplier's bill, drawn as a PDF in the test: its lines (name, amount), total, the payment
   * taken, and the line that the fix-a-line sheet changes.
   */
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
  /**
   * A receipt typed by hand and saved, then given out again on Assign items: `items` are each
   * member's lines, the rest stay with no one; `shared` gets uneven shares (boards Scan, ScanShares).
   */
  openReceipt: {
    title: string;
    paidBy: string;
    lines: { name: string; price: string }[];
    items: Record<string, string[]>;
    shared: string;
  };
  /** Long names and large amounts, with expenses the server does not take (board Stress). */
  stressGroup: { name: string; you: string; others: string[]; expenses: DesignExpense[] };
  /** More than 12 members, so Who are you? shows its search; `search` finds no one. */
  bigGroup: { name: string; you: string; others: string[]; search: string };
  /** Sub-categories of `parent` added until the fixture group is at its limit of its own. */
  categoryNames: { parent: string; names: string[] };
  /**
   * A group with recurring bills, on a phone of its own: made at `since` (so its members are
   * active before the first runs), runs posted at `firstTick`, real Energy bills put in on those
   * runs, then the rest posted at the fixture's clock.
   */
  billsGroup: {
    name: string;
    you: string;
    others: string[];
    since: string;
    firstTick: string;
    bills: DesignBill[];
  };
}

/** An expense typed in on Add expense; `shares` splits it by shares in place of equally. */
export interface DesignExpense {
  title: string;
  amount: string;
  paidBy: string;
  shares?: Record<string, string>;
}

/** A recurring bill of the fixture's `billsGroup`, typed in on the bill editor. */
export interface DesignBill {
  title: string;
  amount: string;
  /** The first date (`YYYY-MM-DD`). */
  first: string;
  /** Amount steps: from each date, this amount. */
  steps?: { from: string; amount: string }[];
  /** The amount changes with each bill: each run counts an estimate. */
  varies?: boolean;
  /** The real bill put in on a run, by its run date. */
  realBills?: Record<string, string>;
}

const FIXTURE_PATH = join(DESIGN_DIR, 'fixture.json');

export function loadDesignFixture(path = FIXTURE_PATH): DesignFixture {
  return JSON.parse(readFileSync(path, 'utf8')) as DesignFixture;
}

/** One line of a drawn receipt: the text on the left and the price on the right. */
export type ReceiptRow = [string, string];

/** The fixture receipts drawn as PNGs (`pnpm design:receipts`), and the rows each was drawn from. */
export const RECEIPTS_DIR = join(DESIGN_DIR, 'receipts');
export const RECEIPTS_INDEX = join(RECEIPTS_DIR, 'receipts.json');

/** The PNG of each photo of a fixture receipt: `<name>-1.png`, `<name>-2.png`... */
export function receiptPictures(name: string, photos: number): string[] {
  return Array.from({ length: photos }, (_, i) => join(RECEIPTS_DIR, `${name}-${i + 1}.png`));
}

/** The fixture's receipts by name (its `$comment` left out). */
export function fixtureReceipts(fixture: DesignFixture): [string, { photos: ReceiptRow[][] }][] {
  return Object.entries(fixture.receipts).filter(([name]) => !name.startsWith('$'));
}

/** What receipts.json keeps for a picture: a hash of the rows it was drawn from. */
export function receiptRowsHash(rows: readonly ReceiptRow[]): string {
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex').slice(0, 16);
}

/** A path the fixture names (from the repository root), made absolute. */
export function fixtureFile(path: string): string {
  return resolve(REPO_ROOT, path);
}

/** `YYYY-MM-DD` of `n` days before the fixture's clock, in its time zone. */
export function fixtureDaysAgo(fixture: DesignFixture, n: number): string {
  const day = new Date(Date.parse(fixture.clock) - n * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: fixture.timezone }).format(day);
}

export function loadDesignMap(path = DESIGN_MAP_PATH): DesignMap {
  return JSON.parse(readFileSync(path, 'utf8')) as DesignMap;
}

/** "/source/flags" becomes a RegExp; anything else stays an exact string. */
export function matcher(value: string): string | RegExp {
  const match = /^\/(.+)\/([a-z]*)$/.exec(value);
  return match ? new RegExp(match[1] ?? '', match[2]) : value;
}

const ROUTES_FILE = resolve(REPO_ROOT, 'apps/web/src/app/routes.tsx');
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

/** Every `path` of the router, with route constants resolved to their values. */
export function appRoutes(source = readFileSync(ROUTES_FILE, 'utf8')): string[] {
  let constants: Map<string, string> | undefined;
  const routes: string[] = [];
  for (const m of source.matchAll(
    /\bpath:\s*(?:'([^']*)'|([A-Z_][A-Z0-9_]*))(,\s*element:\s*<Navigate\b)?/g,
  )) {
    // A redirect shows no screen of its own: the route it goes to has the board.
    if (m[3] !== undefined) continue;
    if (m[1] !== undefined) {
      routes.push(m[1]);
      continue;
    }
    constants ??= constantsIn(WEB_SRC);
    const value = constants.get(m[2] ?? '');
    if (value === undefined) throw new Error(`route constant ${m[2]} has no string value`);
    routes.push(value);
  }
  return routes;
}

function elementProblems(screen: DesignScreen): string[] {
  return (screen.elements ?? [])
    .filter((e) => (e.role === undefined) === (e.text === undefined))
    .map((e) => `${screen.id}: an element needs a role or a text, not both (${JSON.stringify(e)})`);
}

function gapProblems(map: DesignMap, mapped: Set<string>): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const gap of map.gaps) {
    if (seen.has(gap.route)) problems.push(`${gap.route} is listed as a gap twice`);
    if (mapped.has(gap.route))
      problems.push(`${gap.route} has a board and is still listed as a gap`);
    if (gap.ask.trim() === '') problems.push(`${gap.route}: a gap must say which board it needs`);
    seen.add(gap.route);
  }
  return problems;
}

function routeProblems(map: DesignMap, mapped: Set<string>, routes: string[]): string[] {
  const listed = new Set([...mapped, ...map.gaps.map((g) => g.route)]);
  const missing = routes
    .filter((route) => !listed.has(route))
    .map(
      (route) =>
        `${route} has no design board. Add the board to the design canvas first, then pair it in docs/design/screens.json`,
    );
  const known = new Set(routes);
  const stale = [...listed]
    .filter((route) => !known.has(route))
    .map((route) => `${route} is in docs/design/screens.json but not in the app`);
  return [...missing, ...stale];
}

function screenProblems(map: DesignMap, boardExists: (name: string) => boolean): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const screen of map.screens) {
    if (ids.has(screen.id)) problems.push(`screen id ${screen.id} is used twice`);
    ids.add(screen.id);
    if (!boardExists(screen.boards.light)) {
      problems.push(
        `${screen.id}: no picture of board ${screen.boards.light} in docs/design/boards`,
      );
    }
    problems.push(...elementProblems(screen));
  }
  return problems;
}

/** Everything wrong with the map, as sentences. Empty when the map is complete. */
export function designMapProblems(
  map: DesignMap,
  routes: string[],
  boardExists = (name: string) => boardFile(name) !== undefined,
): string[] {
  const mapped = new Set(map.screens.map((s) => s.route));
  return [
    ...gapProblems(map, mapped),
    ...routeProblems(map, mapped, routes),
    ...screenProblems(map, boardExists),
  ];
}
