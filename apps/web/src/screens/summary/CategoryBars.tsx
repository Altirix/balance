import { useState } from 'react';
import { CategoryTile, LineIcon } from '../../components/CategoryTile';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  WalletIcon,
} from '../../components/icons';
import { TOP_CATEGORIES, type CategoryRow } from '../../features/summary';
import { t } from '../../i18n';
import { swapContent } from '../../app/screen-move';

interface Props {
  rows: readonly CategoryRow[];
  /** The group budget's row, shown first (gap 83). */
  group: Omit<CategoryRow, 'visual'> | null;
}

/**
 * By category (boards Summaries, SummaryBudgets): each category's tile, name, amount and share,
 * over a bar in the category's colour. A budgeted row shows "€279.20 of €300" without a share; its
 * bar turns amber from 90% and red over, with the budget in words under it (gap 85). "Whole group"
 * leads when the group has a budget (83). A category with sub-categories opens them in place (84).
 * The top five show first, then "All N categories".
 */
export function CategoryBars({ rows, group }: Props) {
  const s = t.summary;
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, TOP_CATEGORIES);
  return (
    <>
      <ul className="cat-bars">
        {group === null ? null : <GroupRow row={group} />}
        {shown.map((row) => (
          <CategoryItem key={row.id} row={row} />
        ))}
      </ul>
      {rows.length > TOP_CATEGORIES ? (
        <button
          type="button"
          className="summary-card__more"
          aria-expanded={all}
          onClick={() => swapContent(() => setAll(!all))}
        >
          {all ? s.topCategories : s.allCategories(rows.length)}
          {all ? null : <ChevronRightIcon className="icon" />}
        </button>
      ) : null}
    </>
  );
}

/** Amount, share (when not budgeted) and the open/closed chevron of a row. */
function Figures({
  amount,
  share,
  open,
}: Pick<CategoryRow, 'amount' | 'share'> & { open: boolean | null }) {
  return (
    <>
      <span className="cat-bar__amount">{amount}</span>
      {share === null ? null : <span className="text-meta cat-bar__share">{share}</span>}
      {open === null ? null : open ? (
        <ChevronUpIcon className="cat-bar__chevron" />
      ) : (
        <ChevronDownIcon className="cat-bar__chevron" />
      )}
    </>
  );
}

/** The bar and, for a budget, the note under it. The bar only draws what the row says. */
function BarAndNote({ bar, note }: { bar: number; note: string | undefined }) {
  return (
    <>
      <meter className="cat-bar__meter" min={0} max={100} value={bar} aria-hidden="true" />
      {note === undefined ? null : <p className="cat-bar__note">{note}</p>}
    </>
  );
}

function GroupRow({ row }: { row: Omit<CategoryRow, 'visual'> }) {
  return (
    <li className="cat-bar" data-tone="group" data-budget={row.budget?.level}>
      <p className="cat-bar__head">
        <span className="cat-tile" data-tone="group" data-size="summary" aria-hidden="true">
          <WalletIcon className="cat-tile__icon" />
        </span>
        <span className="cat-bar__name">{row.name}</span>
        <Figures amount={row.amount} share={row.share} open={null} />
      </p>
      <BarAndNote bar={row.bar} note={row.budget?.note} />
    </li>
  );
}

function CategoryItem({ row }: { row: CategoryRow }) {
  const s = t.summary;
  const [open, setOpen] = useState(false);
  const subs = row.subcategories;
  const panelId = `cat-subs-${row.id}`;
  const head = (
    <>
      <CategoryTile visual={row.visual} size="summary" />
      <span className="cat-bar__name">{row.name}</span>
      <Figures amount={row.amount} share={row.share} open={subs.length > 0 ? open : null} />
    </>
  );
  return (
    <li className="cat-bar" data-tone={row.visual.tone} data-budget={row.budget?.level}>
      {subs.length > 0 ? (
        <button
          type="button"
          className="cat-bar__head cat-bar__head--button"
          aria-expanded={open}
          aria-controls={panelId}
          aria-label={`${row.name}, ${row.amount}${row.share === null ? '' : `, ${row.share}`}. ${
            open ? s.hideBreakdown(row.name) : s.showBreakdown(row.name)
          }`}
          onClick={() => setOpen(!open)}
        >
          {head}
        </button>
      ) : (
        <p className="cat-bar__head">{head}</p>
      )}
      <BarAndNote bar={row.bar} note={row.budget?.note} />
      {subs.length > 0 && open ? (
        <ul className="cat-bars cat-bars--subs" id={panelId}>
          {subs.map((sub) => (
            <li key={sub.id} className="cat-bar cat-bar--sub" data-budget={sub.budget?.level}>
              <p className="cat-bar__head">
                <LineIcon name={sub.visual.icon} className="cat-bar__sub-icon" />
                <span className="cat-bar__name">{sub.name}</span>
                <span className="cat-bar__amount">{sub.amount}</span>
              </p>
              <BarAndNote bar={sub.bar} note={sub.budget?.note} />
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}
