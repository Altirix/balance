import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from '../src/app/router';
import { describe, expect, it } from 'vitest';
import { BottomNav, NAV_ITEMS } from '../src/components/BottomNav';
import { en } from '../src/i18n/en';

describe('BottomNav', () => {
  it('draws one decorative svg icon in every tab', () => {
    render(
      <MemoryRouter initialEntries={['/group']}>
        <BottomNav />
      </MemoryRouter>,
    );
    const nav = screen.getByRole('navigation', { name: en.common.group });
    const links = within(nav).getAllByRole('link');
    expect(links).toHaveLength(NAV_ITEMS.length);
    const shapes = new Set<string>();
    for (const link of links) {
      const svg = link.querySelector('svg');
      expect(svg).not.toBeNull();
      expect(svg).toHaveAttribute('aria-hidden', 'true');
      expect(svg).toHaveAttribute('viewBox', '0 0 24 24');
      expect(svg?.querySelectorAll('path').length).toBeGreaterThan(0);
      shapes.add(svg?.innerHTML ?? '');
    }
    expect(shapes.size).toBe(NAV_ITEMS.length);
  });
});
