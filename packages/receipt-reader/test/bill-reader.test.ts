import { describe, expect, it } from 'vitest';
import { spreadBill } from '@balance/core';
import { billRows, readBill } from '../src/text/bill';
import type { OcrLine } from '../src/text/types';

/*
 * Made-up bills shaped like the ones real suppliers send (16 Dec): an energy bill that prints
 * charges as minus and credits as plus between two balances, a six-monthly water bill with
 * Direct Debit payments, a broadband bill with discounts already taken off, an annual council
 * charge, and a one line invoice. No real names, addresses or amounts.
 */

const pick = (r: ReturnType<typeof readBill>) =>
  r.lines.map((l) => [l.kind, l.amount, l.from, l.to]);

describe('reading a supplier bill (16 Dec, bill reader)', () => {
  it('reads an energy bill between two balances, and not its detail pages again', () => {
    const r = readBill([
      'Your energy account',
      '27th Jan. 2026 - 26th Feb. 2026',
      'On 27th Jan. 2026 your previous balance was   -£100.00',
      '1. We have charged you',
      'Based on your meter readings. VAT included.',
      'Electricity   26th Jan. 2026 - 10th Feb. 2026   - £40.00',
      'Electricity   11th Feb. 2026 - 25th Feb. 2026   - £45.50',
      '2. We have credited you',
      'Reversed electricity charge   24th Feb. 2026   + £12.34',
      '(16th Aug. 2024 - 22nd Sept. 2024)',
      'Customer service gesture   20th Feb. 2026   + £5.00',
      '3. You have paid',
      'Direct Debit collection - 28th Jan. 2026   + £150.00',
      '4. We have refunded you',
      '2nd Feb. 2026   - £50.00',
      'On 26th Feb. 2026 your new balance is   -£68.16',
      'Your Charges In Detail',
      'Energy Used   300.0 kWh @ 25.00p/kWh   £75.00',
      'Standing Charge   31 days @ 33.87p/day   £10.50',
      'Total Electricity Charges   £85.50',
    ]);
    expect(r.check).toBe('adds-up');
    expect(r.period).toEqual({ from: '2026-01-27', to: '2026-02-26' });
    expect(pick(r)).toEqual([
      ['charge', 4000, '2026-01-26', '2026-02-10'],
      ['charge', 4550, '2026-02-11', '2026-02-25'],
      ['credit', 1234, '2024-08-16', '2024-09-22'],
      ['credit', 500, '2026-02-20', '2026-02-20'],
    ]);
    expect(r.payments).toEqual([
      { on: '2026-01-28', amount: 15000 },
      { on: '2026-02-02', amount: -5000 },
    ]);
  });

  it('reads a credit whose period is printed above it, as text copied from a bill', () => {
    const r = readBill([
      'On 1st Jan. 2026 your previous balance was   £0.00',
      '1. We have charged you',
      'Electricity 1st Dec. 2025 - 31st Dec. 2025 - £60.00',
      '2. We have credited you',
      'Reversed electricity charge',
      '(1st Nov. 2025 - 30th Nov. 2025)',
      '15th Jan. 2026 + £55.00',
      'On 16th Jan. 2026 your new balance is   -£5.00',
    ]);
    expect(pick(r)).toEqual([
      ['charge', 6000, '2025-12-01', '2025-12-31'],
      ['credit', 5500, '2025-11-01', '2025-11-30'],
    ]);
    expect(r.lines[1]?.label).toBe('Reversed electricity charge');
  });

  it('reads a six-monthly water bill, its Direct Debits apart, side notes left out', () => {
    const r = readBill([
      'For 1 Jan 2026 to 30 Jun 2026',
      'Balance from your last bill   £1.00 credit',
      'Payments received. Thank you   £60.00 credit   Why is my bill higher?',
      'Charges this bill   £55.55',
      'Account balance   £5.45 credit',
      'Your charges in detail',
      'Standing charge   181 days @ £0.0700000/day   £12.67',
      'Water used   40 m³ @ £1.0720/m³   £42.88',
      'Total Charges   £55.55',
      'Balance from previous bill   £1.00 credit',
      '28 Jan 2026   -£10.00',
      '28 Feb 2026   -£10.00   • A note about your Direct Debit',
      'Total Payments made   -£20.00',
    ]);
    expect(r.check).toBe('adds-up');
    expect(r.total).toBe(5555);
    expect(pick(r)).toEqual([
      ['charge', 1267, '2026-01-01', '2026-06-30'],
      ['charge', 4288, '2026-01-01', '2026-06-30'],
    ]);
    expect(r.payments.map((p) => p.on)).toEqual(['2026-01-28', '2026-02-28']);
  });

  it('leaves out discounts a broadband bill already took off, and lines of nothing', () => {
    const r = readBill([
      'Broadband bill',
      '26 December - 25 January',
      'Home WiFi   £0.00',
      'Fibre 500   £40.00 £20.00',
      'In-Contract discount: -£5.00',
      'Subscription Discounted: -£15.00',
      'Router Delivery Charge   £9.95 £0.00',
      'Free Router Delivery Charge: -£9.95',
      'Total bill statement   £20.00',
      '1 credit adjustment received   -£8.00',
      '1 payment received   -£12.00',
      'Balance   £0.00',
      'Bill generated on 12th December 2025',
      'Offer end date: 29th August 2027',
    ]);
    // No year on the period: the years that put it nearest the bill's date.
    expect(r.period).toEqual({ from: '2025-12-26', to: '2026-01-25' });
    expect(pick(r)).toEqual([
      ['charge', 2000, '2025-12-26', '2026-01-25'],
      ['credit', 800, '2025-12-26', '2026-01-25'],
    ]);
    expect(r.check).toBe('adds-up');
  });

  it('reads a bill a credit paid off, its brought forward balance printed after the charges', () => {
    const r = readBill([
      '26 March - 25 April',
      'Fibre 500   £40.00 £20.00',
      'Subscription Discounted: -£20.00',
      'Total bill statement   £20.00',
      'Balance brought forward   -£4.00',
      '1 credit adjustment received   -£20.00',
      'Balance   Credit £4.00',
      'Bill generated on 12th March 2026',
    ]);
    expect(r.check).toBe('adds-up');
    expect(pick(r)).toEqual([
      ['charge', 2000, '2026-03-26', '2026-04-25'],
      ['credit', 2000, '2026-03-26', '2026-04-25'],
    ]);
  });

  it('reads an annual charge with its parts, and a one line invoice', () => {
    const council = readBill([
      'Charge For The Period   01-Apr-2026 31-Mar-2027',
      'Town Council   £1,500.00',
      'Fire & Rescue   £80.00',
      'Police   £250.00',
      'Annual Charge for the year   £1,830.00',
    ]);
    expect(council.check).toBe('adds-up');
    expect(pick(council).map((l) => l[1])).toEqual([150000, 8000, 25000]);
    expect(council.period).toEqual({ from: '2026-04-01', to: '2027-03-31' });
    const invoice = readBill([
      'Service Period:   21/09/2026 - 20/10/2026',
      'Home Broadband   1   £20.83   £4.17   £25.00',
      'Total   £25.00',
    ]);
    expect(pick(invoice)).toEqual([['charge', 2500, '2026-09-21', '2026-10-20']]);
  });

  it('says when the lines do not add up, or there is nothing to read', () => {
    expect(
      readBill(['For 1 Jan 2026 to 31 Jan 2026', 'Gas   £10.00', 'Total   £12.00']).check,
    ).toBe('differs');
    expect(readBill(['Thank you for being a customer']).check).toBe('none');
  });

  it('spreads what it read over the runs of the bill', () => {
    const r = readBill(['For 1 Jan 2026 to 28 Feb 2026', 'Water used   £59.00', 'Total   £59.00']);
    const runs = [
      { id: 'jan', start: '2026-01-01', end: '2026-01-31', amount: 2500, estimate: true },
      { id: 'feb', start: '2026-02-01', end: '2026-02-28', amount: 2500, estimate: true },
    ];
    expect(spreadBill(r.lines, runs).changes.map((c) => [c.id, c.after])).toEqual([
      ['jan', 3100],
      ['feb', 2800],
    ]);
  });
});

describe('the rows of a bill page', () => {
  const cell = (text: string, x0: number, y0: number, x1 = x0 + text.length * 8): OcrLine => ({
    text,
    bbox: { x0, y0, x1, y1: y0 + 20 },
  });

  it('joins the cells of a row and leaves out a side column of prose', () => {
    const side = [
      'Could you pay less? It might be worth',
      'thinking about switching your tariff',
      'You could save £61.15 a year by moving',
      'to a fixed tariff. Contact our team to',
      'find out if this would suit you and see',
      'more about your tariff overleaf here.',
    ].map((t, i) => cell(t, 700, 100 + i * 40));
    const rows = billRows({
      width: 1200,
      height: 1600,
      lines: [
        ...side,
        cell('Electricity', 80, 102),
        cell('1st Jan. 2026 - 31st Jan. 2026', 300, 102),
        cell('- £50.00', 600, 102),
        cell('Period: 1 Jan 2026 to 31 Jan 2026', 700, 400),
        cell('Standing charge long label here', 700, 440),
        cell('£9.00', 1100, 440),
      ],
    });
    expect(rows).toEqual([
      'Electricity   1st Jan. 2026 - 31st Jan. 2026   - £50.00',
      'Period: 1 Jan 2026 to 31 Jan 2026',
      'Standing charge long label here   £9.00',
    ]);
  });
});
