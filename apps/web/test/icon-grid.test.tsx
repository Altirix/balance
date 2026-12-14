import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { en } from '../src/i18n/en';
import { IconGrid } from '../src/screens/categories/IconGrid';

/* The icon grid of the category form (board CategoryIcons, gap 53). */

function Harness({ start }: { start: string }) {
  const [value, setValue] = useState(start);
  return (
    <>
      <p id="category-icon-label">{en.categories.icon}</p>
      <IconGrid value={value} onChange={setValue} tone="teal" />
      <output>{value}</output>
    </>
  );
}

const group = () => screen.getByRole('radiogroup', { name: en.categories.icon });

describe('IconGrid', () => {
  it('offers the 32 line icons, none picked for a new category, tag first', async () => {
    render(<Harness start="" />);
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(32);
    expect(radios[0]).toHaveAccessibleName('tag');
    expect(radios.filter((r) => r.getAttribute('aria-checked') === 'true')).toHaveLength(0);
    expect(radios[0]).toHaveAttribute('tabindex', '0');
    await userEvent.click(screen.getByRole('radio', { name: 'gamepad' }));
    expect(screen.getByRole('status')).toHaveTextContent('gamepad-2');
  });

  it('shows none picked for a stored emoji (gap 96), and arrows move the pick', async () => {
    render(<Harness start="🐶" />);
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(32);
    expect(radios.filter((r) => r.getAttribute('aria-checked') === 'true')).toHaveLength(0);
    radios[0]?.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'utensils' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'utensils' })).toHaveFocus();
    expect(group()).toBeVisible();
  });
});
