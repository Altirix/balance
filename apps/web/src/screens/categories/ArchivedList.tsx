import type { CategoryRecord, ProjectionState } from '@balance/core';
import { CategoryGlyph } from '../../components/CategoryTile';
import { archivedCategories, isHiddenCategory } from '../../features/categories';
import { categoryVisual } from '../../features/categories/visual';
import { categoryDisplay } from '../../features/expenses/view';
import { t } from '../../i18n';

/** Archived categories, and the live sub-categories that an archived parent hides (D37). */
export function ArchivedList({
  state,
  live,
}: {
  state: ProjectionState;
  live: readonly CategoryRecord[];
}) {
  const c = t.categories;
  const archived = [
    ...archivedCategories(state),
    ...live.filter((category) => isHiddenCategory(state, category.id)),
  ];
  if (archived.length === 0) return null;
  return (
    <section aria-labelledby="categories-archived">
      <h2 id="categories-archived" className="cat-page__eyebrow">
        {c.archivedHeading}
      </h2>
      <p className="cat-page__hint">{c.archivedHint}</p>
      <ul className="category-chips" aria-label={c.archivedList}>
        {archived.map((category) => (
          <li key={category.id} className="category-chip">
            <span aria-hidden="true">
              <CategoryGlyph visual={categoryVisual(state, category.id)} />
            </span>{' '}
            {categoryDisplay(state, category.id).label}
          </li>
        ))}
      </ul>
    </section>
  );
}
