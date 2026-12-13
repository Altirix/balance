import { useState } from 'react';
import { CategoryTile } from '../../components/CategoryTile';
import { ChevronRightIcon } from '../../components/icons';
import { TOP_CATEGORIES, type CategoryRow } from '../../features/summary/view';
import { t } from '../../i18n';

/**
 * By category (board Summaries): each category's tile, name, amount and share, over a bar in the
 * category's colour. A budgeted category's bar turns amber near its budget and red over it, with
 * the budget in words under it. The top five show first, then "All N categories".
 */
export function CategoryBars({ rows }: { rows: readonly CategoryRow[] }) {
  const s = t.summary;
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, TOP_CATEGORIES);
  return (
    <>
      <ul className="cat-bars">
        {shown.map((row) => (
          <li
            key={row.id}
            className="cat-bar"
            data-tone={row.visual.tone}
            data-budget={row.budget?.level}
          >
            <p className="cat-bar__head">
              <CategoryTile visual={row.visual} size="summary" />
              <span className="cat-bar__name">{row.name}</span>
              <span className="cat-bar__amount">{row.amount}</span>
              <span className="cat-bar__share">{row.share}</span>
            </p>
            {/* The amount and share are written beside it: the bar only draws them. */}
            <meter
              className="cat-bar__meter"
              min={0}
              max={100}
              value={row.bar}
              aria-hidden="true"
            />
            {row.budget === null ? null : <p className="cat-bar__note">{row.budget.note}</p>}
          </li>
        ))}
      </ul>
      {rows.length > TOP_CATEGORIES ? (
        <button
          type="button"
          className="summary-card__more"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? s.topCategories : s.allCategories(rows.length)}
          {all ? null : <ChevronRightIcon className="icon" />}
        </button>
      ) : null}
    </>
  );
}
