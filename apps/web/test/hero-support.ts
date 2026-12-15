import { screen } from '@testing-library/react';

/**
 * The amount of a screen's AmountHero, found by its text ("£ 120.00"). The sign and symbol sit in
 * their own span, so a plain text query would not find the amount whole.
 */
export function findHeroAmount(text: string): Promise<HTMLElement> {
  return screen.findByText(
    (_, el) =>
      el?.classList.contains('amount-hero__amount') === true &&
      el.textContent?.replace(/\s+/g, ' ').startsWith(text) === true,
  );
}
