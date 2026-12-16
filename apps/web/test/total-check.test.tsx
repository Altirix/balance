import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TotalCheck } from '../src/screens/scan/TotalCheck';

function check(folded: boolean, onAdd = vi.fn()) {
  return (
    <TotalCheck
      gap={{ kind: 'left', gap: 150 }}
      items={850}
      printed={1000}
      suspect={false}
      currency="GBP"
      adds={[{ label: 'Add Water £1.50', onAdd }]}
      folded={folded}
      onAddLine={vi.fn()}
      onUseSum={vi.fn()}
    />
  );
}

describe('the total check', () => {
  it('puts the quick adds over the two fixes', async () => {
    const onAdd = vi.fn();
    render(check(false, onAdd));
    const names = screen.getAllByRole('button').map((b) => b.textContent);
    expect(names[0]).toBe('Add Water £1.50');
    expect(names).toHaveLength(3);
    await userEvent.click(screen.getByRole('button', { name: 'Add Water £1.50' }));
    expect(onAdd).toHaveBeenCalledOnce();
  });

  it('folds to its first line while an item is open, and opens on a click', async () => {
    const { container, rerender } = render(check(true));
    const card = () => container.querySelector('details')!;
    expect(card().open).toBe(false);
    await userEvent.click(container.querySelector('summary')!);
    expect(card().open).toBe(true);
    // Closing the item unfolds it again.
    rerender(check(false));
    expect(card().open).toBe(true);
    rerender(check(true));
    expect(card().open).toBe(false);
  });
});
