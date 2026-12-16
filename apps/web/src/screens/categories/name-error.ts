import { MAX_CATEGORY_NAME_LENGTH } from '@balance/schema';
import type { categoryNameProblem } from '../../features/categories';
import { t } from '../../i18n';

/** The words for a category name problem; null when the name is fine. */
export function nameErrorOf(problem: ReturnType<typeof categoryNameProblem>): string | null {
  const c = t.categories;
  if (problem === null) return null;
  if (problem === 'duplicate') return c.errorDuplicate;
  return problem === 'chars' ? c.errorChars : c.errorName(MAX_CATEGORY_NAME_LENGTH);
}
