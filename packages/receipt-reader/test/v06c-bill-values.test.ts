import { spreadBill } from '@balance/core';
import { IsoDate, PositiveMinorAmount } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { readBill, type BillReading } from '../src/text/bill';

/*
 * Review IP-4: the bill reader is the boundary of the bill path. A supplier's PDF can print a
 * reference that looks like a date (`31.02.2024`), a far date, or an amount with many digits; the
 * reading must hold only calendar dates in the schema's years and amounts the schema takes, so
 * `spreadBill` on the check screen can not throw.
 */

function expectInRange(reading: BillReading): void {
  for (const line of reading.lines) {
    expect(IsoDate.safeParse(line.from).success).toBe(true);
    expect(IsoDate.safeParse(line.to).success).toBe(true);
    expect(PositiveMinorAmount.safeParse(line.amount).success).toBe(true);
  }
  if (reading.period !== null) {
    expect(IsoDate.safeParse(reading.period.from).success).toBe(true);
    expect(IsoDate.safeParse(reading.period.to).success).toBe(true);
  }
  for (const p of reading.payments)
    if (p.on !== null) expect(IsoDate.safeParse(p.on).success).toBe(true);
  expect(() => spreadBill(reading.lines, [])).not.toThrow();
}

describe('bill reader values (IP-4)', () => {
  it('does not read a day the month does not have', () => {
    const reading = readBill(['Gas 31/02/2024 - 31/04/2024 £10.00']);
    expectInRange(reading);
    expect(reading.lines.map((l) => [l.from, l.to])).not.toContainEqual([
      '2024-02-31',
      '2024-04-31',
    ]);
  });

  it('does not read a year outside 2000 to 2100', () => {
    for (const text of [
      'Gas 01/01/0001 - 31/12/9999 £10.00',
      'Gas 01/01/0000 - 02/01/0000 £10.00',
      'Gas 01/01/1990 - 31/01/1990 £10.00',
    ]) {
      const reading = readBill([text]);
      expectInRange(reading);
      expect(reading.lines).toEqual([]);
    }
  });

  it('keeps a far date out of the year guess for dates with no year', () => {
    const reading = readBill([
      'Customer since 01/01/1990',
      'Standing charge 1 Mar - 31 Mar £12.00',
      'Bill date 02/04/2026',
    ]);
    expectInRange(reading);
    expect(reading.lines.map((l) => [l.from, l.to, l.amount])).toEqual([
      ['2026-03-01', '2026-03-31', 1200],
    ]);
  });

  it('does not read an amount with too many digits', () => {
    for (const digits of ['99999999999999999', '9'.repeat(400)]) {
      const reading = readBill([`Period 1/1/2026 - 31/1/2026 £${digits}.99`, 'Gas £10.00']);
      expectInRange(reading);
      expect(reading.lines.map((l) => l.amount)).toEqual([1000]);
      expect(reading.total === null || PositiveMinorAmount.safeParse(reading.total).success).toBe(
        true,
      );
    }
  });

  it('still reads a leap day and a two-digit year', () => {
    const reading = readBill(['Gas 29/02/2024 - 31/03/24 £10.00']);
    expect(reading.lines.map((l) => [l.from, l.to])).toEqual([['2024-02-29', '2024-03-31']]);
  });

  it('drops the 29th of February when the guessed year has none', () => {
    const reading = readBill(['Bill date 05/03/2027', 'Gas 29 Feb - 31 Mar £10.00']);
    expectInRange(reading);
  });
});
