import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
    // The chart is as wide as its months, never stretched: a lone month is one slot.
    expect(Number(container.querySelector('svg')?.getAttribute('width'))).toBeLessThanOrEqual(64);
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

  it('draws every month and shows the amount of the month you pick', async () => {
    const months = Array.from({ length: 26 }, (_, i) => ({
      month: `${2024 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`,
      total: 1000 * (i + 1),
    }));
    const { container } = render(<MonthChart months={months} currency="EUR" />);
    expect(container.querySelectorAll('rect.chart__bar')).toHaveLength(26);
    expect(
      screen.getByRole('region', { name: /^Chart of spending by month, scrolls sideways/ }),
    ).toHaveAttribute('tabindex', '0');
    expect(screen.getByText('Spending by month', { selector: 'figcaption' })).toHaveClass(
      'sr-only',
    );
    // The newest month shows first; picking an older bar shows its amount.
    expect(screen.getByText(/Feb 2026: €260.00/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Jan 2024, €10.00' }));
    expect(screen.getByText('Jan 2024: €10.00')).toBeVisible();
  });
});
