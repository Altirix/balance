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
      suggestions={[{ key: 'w', name: 'Water £1.50', note: 'Only OCR found this', onAdd }]}
      onAddItem={vi.fn()}
      folded={folded}
      onAddLine={vi.fn()}
      onUseSum={vi.fn()}
    />
  );
}

describe('the total check', () => {
  it('puts the suggested lines and the quick add over the two fixes', async () => {
    const onAdd = vi.fn();
    render(check(false, onAdd));
    const names = screen.getAllByRole('button').map((b) => b.textContent);
    expect(names[0]).toBe('Water £1.50Only OCR found this');
    expect(names[1]).toMatch(/^Add an item of £\s1\.50$/);
    expect(names).toHaveLength(4);
    await userEvent.click(screen.getByRole('button', { name: /^Water/ }));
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
