import type { GroupSummary, InstanceStats } from './queries';

/** Replaces control characters, so a group or member name cannot move or recolour a terminal. */
export function clean(text: string): string {
  return text.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ');
}

/** Bytes as `1.5 MiB`. Exact bytes are in the JSON output. */
export function humanBytes(bytes: number): string {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return unit === 0 ? `${value} B` : `${value.toFixed(1)} ${units[unit]}`;
}

function fit(text: string, width: number, right = false): string {
  const t = clean(text);
  const cut = t.length > width ? `${t.slice(0, width - 1)}~` : t;
  return right ? cut.padStart(width) : cut.padEnd(width);
}

const day = (iso: string | null): string => (iso === null ? '-' : iso.slice(0, 10));
const minute = (iso: string | null): string =>
  iso === null ? '-' : `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;

/** State as one cell: `active`, `pending 2027-01-31`, `deleting`. */
export function stateText(g: Pick<GroupSummary, 'state' | 'deletion_planned_on'>): string {
  if (g.state === 'deletion_pending') return `pending ${g.deletion_planned_on ?? ''}`.trim();
  return g.state;
}

interface Column {
  head: string;
  width: number;
  right: boolean;
  cell: (g: GroupSummary) => string;
}

const COLUMNS: Column[] = [
  { head: 'ID', width: 36, right: false, cell: (g) => g.id },
  { head: 'NAME', width: 24, right: false, cell: (g) => g.name },
  { head: 'CREATED', width: 10, right: false, cell: (g) => day(g.created_at) },
  { head: 'LAST EVENT', width: 16, right: false, cell: (g) => minute(g.last_event_at) },
  {
    head: 'MEMBERS',
    width: 7,
    right: true,
    cell: (g) => `${g.members_active}/${g.members_archived}`,
  },
  { head: 'EXPENSES', width: 8, right: true, cell: (g) => String(g.expenses) },
  { head: 'EVENTS', width: 7, right: true, cell: (g) => String(g.events) },
  { head: 'EVENT SIZE', width: 10, right: true, cell: (g) => humanBytes(g.event_bytes) },
  { head: 'FILES', width: 10, right: true, cell: (g) => humanBytes(g.file_bytes) },
  { head: 'PIN', width: 3, right: false, cell: (g) => (g.pin_set ? 'yes' : 'no') },
  { head: 'STATE', width: 18, right: false, cell: (g) => stateText(g) },
];

/** Header line of the table. Columns have fixed widths so rows can stream. */
export function tableHeader(): string {
  return `${COLUMNS.map((c) => fit(c.head, c.width, c.right)).join('  ')}\n`;
}

/** One table row. A long name is cut with `~`. */
export function tableRow(g: GroupSummary): string {
  return `${COLUMNS.map((c) => fit(c.cell(g), c.width, c.right)).join('  ')}\n`;
}

/** `key  value` lines of `groups show` and `stats`. */
export function detailLines(pairs: readonly (readonly [string, string])[]): string {
  const width = Math.max(...pairs.map(([k]) => k.length));
  return pairs.map(([k, v]) => `${k.padEnd(width)}  ${clean(v)}\n`).join('');
}

const percent = (used: number, cap: number): string => `${((used / cap) * 100).toFixed(1)}%`;

/** Text of `stats`. */
export function statsText(
  s: InstanceStats,
  caps: { groups: number; eventBytes: number; fileBytes: number },
): string {
  const total = s.groups.active + s.groups.deletion_pending + s.groups.deleting;
  const lines = detailLines([
    ['groups active', String(s.groups.active)],
    ['groups deletion pending', String(s.groups.deletion_pending)],
    ['groups deleting', String(s.groups.deleting)],
    ['groups deleted (tombstones)', String(s.groups.deleted)],
    ['groups stored', `${total} of ${caps.groups} (${percent(total, caps.groups)})`],
    ['events', String(s.events)],
    [
      'event bytes',
      `${humanBytes(s.event_bytes)} of ${humanBytes(caps.eventBytes)} (${percent(s.event_bytes, caps.eventBytes)})`,
    ],
    ['files', String(s.files)],
    [
      'file bytes',
      `${humanBytes(s.file_bytes)} of ${humanBytes(caps.fileBytes)} (${percent(s.file_bytes, caps.fileBytes)})`,
    ],
  ]);
  const months = s.created_per_month.map((m) => `${m.month}  ${String(m.groups).padStart(6)}\n`);
  return `${lines}\ngroups created per month (groups still stored)\n${months.join('')}`;
}
