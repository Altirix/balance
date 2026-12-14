import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from '../src/app/router';
import { describe, expect, it } from 'vitest';
import { TransferList } from '../src/screens/balances/TransferList';

describe('TransferList', () => {
  const transfers = [
    { from: 'a', to: 'b', amount: 5074 },
    { from: 'c', to: 'b', amount: 26378 },
  ];
  const names: Record<string, string> = { a: 'Marta', b: 'Tiago', c: 'Jonas' };

  it('makes each card one link to Settle up, with no Pay button (D47)', () => {
    render(
      <MemoryRouter>
        <TransferList transfers={transfers} currency="EUR" nameOf={(id) => names[id] ?? id} />
      </MemoryRouter>,
    );
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(item.className).toBe('transfer-item');
      const links = within(item).getAllByRole('link');
      expect(links).toHaveLength(1);
      expect(links[0]?.getAttribute('href')).toMatch(/^\/group\/settle\?from=/);
    }
  });
});
