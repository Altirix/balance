import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { TransferList } from '../src/screens/balances/TransferList';
import { MonthChart } from '../src/screens/summary/MonthChart';

describe('TransferList', () => {
  const transfers = [
    { from: 'a', to: 'b', amount: 5074 },
    { from: 'c', to: 'b', amount: 26378 },
  ];
  const names: Record<string, string> = { a: 'Marta', b: 'Tiago', c: 'Jonas' };

  it('puts the Pay button inside the card of the transfer it belongs to', () => {
    render(
      <MemoryRouter>
        <TransferList
          transfers={transfers}
          currency="EUR"
          nameOf={(id) => names[id] ?? id}
          canPay={(x) => x.from === 'a'}
        />
      </MemoryRouter>,
    );
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(items[0] as HTMLElement).getByRole('link', { name: 'Pay Tiago' })).toBeTruthy();
    expect(within(items[1] as HTMLElement).queryByRole('link', { name: /^Pay / })).toBeNull();
    for (const item of items) expect(item.className).toBe('transfer-item');
  });
});

describe('MonthChart', () => {
  it('keeps the bar of a lone month narrow instead of filling the chart', () => {
    const { container } = render(
      <MonthChart months={[{ month: '2026-12', total: 50787 }]} currency="EUR" />,
    );
    const bar = container.querySelector('rect.chart__bar');
    expect(Number(bar?.getAttribute('width'))).toBeLessThanOrEqual(48);
    expect(Number(bar?.getAttribute('x'))).toBeGreaterThan(100);
  });

  it('gives many months equal slots', () => {
    const months = Array.from({ length: 6 }, (_, i) => ({
      month: `2026-0${i + 1}`,
      total: 1000 * (i + 1),
    }));
    const { container } = render(<MonthChart months={months} currency="EUR" />);
    const bars = [...container.querySelectorAll('rect.chart__bar')];
    expect(bars).toHaveLength(6);
    expect(new Set(bars.map((b) => b.getAttribute('width'))).size).toBe(1);
  });
});
