import type { ScanDraft } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  TOTALS_ID,
  applyRow,
  chooseAll,
  chooseRow,
  filesKey,
  noReadings,
  reviewFromSession,
  reviewMarks,
  startSession,
  syncAfterEdit,
  unresolvedIds,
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
  it('starts on the side that balances and counts each difference as open', () => {
    const s = session();
    expect(s.choices.fallback).toBe('a');
    expect(unresolvedIds(s)).toEqual(['a1b1', 'b2']);
  });

  it('puts the row ids on the lines and keeps what the member typed about the expense', () => {
    const s = session();
    const base = { ...reviewFromScan(device, [], defaults), title: 'Mine' };
    const state = reviewFromSession(s, base);
    expect(state.title).toBe('Mine');
    expect(state.lines.map((l) => l.rowId)).toEqual(['a0b0', 'a1b1']);
  });

  it('brings a line back after the one above it, and removes it again', () => {
    const base = reviewFromSession(session(), reviewFromScan(device, [], defaults));
    const keep = chooseRow(session(), 'b2', 'b');
    const added = applyRow(base, keep, 'b2');
    expect(added.lines.map((l) => l.name)).toEqual(['Tea', 'Cake', 'Scone']);
    const gone = applyRow(added, chooseRow(keep, 'b2', 'drop'), 'b2');
    expect(gone.lines.map((l) => l.name)).toEqual(['Tea', 'Cake']);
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

  it('chooses every differing row at once, and the totals', () => {
    const all = chooseAll(session().result, 'b');
    expect(all).toEqual({ rows: { a1b1: 'b', b2: 'b' }, totals: 'b', fallback: 'b' });
  });

  it('lists a row with no line as a mark of its own, after the line above it', () => {
    const s = session();
    const state = reviewFromSession(s, reviewFromScan(device, [], defaults));
    const marks = reviewMarks(s, state);
    const cake = state.lines.find((l) => l.rowId === 'a1b1');
    expect(marks.ghosts[cake?.key ?? '']?.map((g) => g.row.id)).toEqual(['b2']);
    expect(marks.totals.differs).toBe(false);
    expect(marks.unresolved).not.toContain(TOTALS_ID);
  });
});
