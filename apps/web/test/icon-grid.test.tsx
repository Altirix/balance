import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { iconText } from '../src/features/categories/visual';
import { en } from '../src/i18n/en';
import { IconGrid } from '../src/screens/categories/IconGrid';

/* The icon grid of the category form (board CategoryIcons, gap 53). */

function Harness({ start }: { start: string }) {
  const [value, setValue] = useState(start);
  return (
    <>
      <p id="category-icon-label">{en.categories.icon}</p>
      <IconGrid value={value} onChange={setValue} />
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

  it('shows a stored emoji as the picked first tile, and arrows move the pick', async () => {
    render(<Harness start="🐶" />);
    const first = screen.getAllByRole('radio')[0];
    expect(first).toHaveAccessibleName(en.categories.iconEmoji('🐶'));
    expect(first).toBeChecked();
    first?.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'tag' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'tag' })).toHaveFocus();
    expect(group()).toBeVisible();
  });

  it('keeps line icon keys out of text', () => {
    expect(iconText('dumbbell')).toBe('');
    expect(iconText('🐶')).toBe('🐶');
  });
});
