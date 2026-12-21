import type { ScanDraft } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  TOTALS_ID,
  attachRows,
  chooseAll,
  filesKey,
  noReadings,
  reviewFromSession,
  startSession,
  syncAfterEdit,
  withReading,
  type Reading,
} from '../src/features/scan/compare';
import { reviewFromScan } from '../src/features/scan/review';
import { gbpDraft } from './scan-support';

const defaults = { date: '2026-01-01', payerId: 'm1', currency: 'GBP' };
const device = gbpDraft();
const server: ScanDraft = gbpDraft({
  items: [
    { name: 'Tea', quantity: 2, unit_minor: 250, line_minor: 500 },
    { name: 'Cake', quantity: 1, unit_minor: 250, line_minor: 250 },
    { name: 'Scone', quantity: 1, unit_minor: 150, line_minor: 150 },
  ],
});
const reading = (draft: ScanDraft, key = 'k'): Reading => ({ draft, warnings: [], key });
const session = () => {
  const s = startSession({ device: reading(device), server: reading(server) }, 'a');
  if (s === null) throw new Error('no session');
  return s;
};

describe('readings in memory', () => {
  it('drops a reading of other photos when a new one arrives', () => {
    const one = withReading(noReadings, 'device', reading(device, 'x'));
    expect(withReading(one, 'server', reading(server, 'x')).device).not.toBeNull();
    expect(withReading(one, 'server', reading(server, 'y')).device).toBeNull();
  });

  it('keys the photos by name, size, date, and type, never by content', () => {
    const a = new File(['abc'], 'a.jpg', { type: 'image/jpeg', lastModified: 1 });
    expect(filesKey([a])).toBe('a.jpg:3:1:image/jpeg');
  });

  it('refuses to compare readings of two currencies', () => {
    const other = { ...server, currency: 'EUR' };
    expect(startSession({ device: reading(device), server: reading(other) }, 'a')).toBeNull();
  });
});

describe('the review of a compare', () => {
  it('puts the row ids on the lines and keeps what the member typed about the expense', () => {
    const s = session();
    const base = { ...reviewFromScan(device, [], defaults), title: 'Mine' };
    const state = reviewFromSession(s, base);
    expect(state.title).toBe('Mine');
    expect(state.lines.map((l) => l.rowId)).toEqual(['a0b0', 'a1b1']);
  });

  it('settles a mark on a hand edit and on a removed line', () => {
    const s = session();
    const state = reviewFromSession(s, reviewFromScan(device, [], defaults));
    const edited = {
      ...state,
      lines: state.lines.map((l) => (l.rowId === 'a1b1' ? { ...l, price: '9.99' } : l)),
    };
    expect(syncAfterEdit(s, state, edited).settled).toContain('a1b1');
    const removed = { ...state, lines: state.lines.filter((l) => l.rowId !== 'a1b1') };
    expect(syncAfterEdit(s, state, removed).choices.rows['a1b1']).toBe('drop');
  });

  it('settles the totals mark when a total or the tax table is edited by hand', () => {
    const s = session();
    const state = reviewFromSession(s, reviewFromScan(device, [], defaults));
    expect(syncAfterEdit(s, state, { ...state, title: 'Lunch' }).settled).toEqual([]);
    expect(syncAfterEdit(s, state, { ...state, tip: '1.00' }).settled).toEqual([TOTALS_ID]);
  });

  it('finds the row of a server review line by its server index', () => {
    // The server read a line at the top that the device missed: its indexes are one ahead.
    const top = { name: 'Bag', quantity: 1, unit_minor: 10, line_minor: 10 };
    const ahead = gbpDraft({ items: [top, ...server.items] });
    const s = startSession({ device: reading(device), server: reading(ahead) }, 'b');
    if (s === null) throw new Error('no session');
    const review = { ...reviewFromScan(ahead, [], defaults), source: 'server' as const };
    const rows = attachRows(review, s).lines.map((l) => [l.name, l.rowId]);
    expect(rows).toEqual([
      ['Bag', 'b0'],
      ['Tea', 'a0b1'],
      ['Cake', 'a1b2'],
      ['Scone', 'b3'],
    ]);
  });

  it('chooses every differing row at once, and the totals', () => {
    const all = chooseAll(session().result, 'b');
    expect(all).toEqual({ rows: { a1b1: 'b', b2: 'b' }, totals: 'b', fallback: 'b' });
  });
});
