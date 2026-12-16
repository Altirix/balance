import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect } from './fixtures.ts';

/** The WCAG 2.2 AA rule sets of axe. */
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** One line a violation: rule, impact, and the first few elements, for a readable failure. */
function describeViolations(violations: Awaited<ReturnType<AxeBuilder['analyze']>>['violations']) {
  return violations.map((v) => {
    const targets = v.nodes
      .slice(0, 3)
      .map((n) => n.target.join(' '))
      .join(', ');
    return `${v.id} (${v.impact ?? 'unknown'}): ${v.help}. ${v.nodes.length} element(s): ${targets}`;
  });
}

/**
 * Rules left out, each with its reason. `label-content-name-mismatch`: list rows (expenses,
 * members) are one link with a short spoken summary that starts with the visible title, such as
 * "Groceries, £ 48.00, today". Voice control finds them by the title, which is what WCAG 2.5.3
 * asks; the rule also wants the category, payer and share lines in the name, which would make
 * every row long to hear.
 */
const DISABLED_RULES = ['label-content-name-mismatch'];

/** Runs axe on the page as it is now and fails on any WCAG 2.2 AA violation. */
export async function expectAccessible(page: Page, screen: string): Promise<void> {
  const result = await new AxeBuilder({ page })
    .withTags(WCAG_TAGS)
    .disableRules(DISABLED_RULES)
    .analyze();
  expect(describeViolations(result.violations), `axe on ${screen}`).toEqual([]);
}
