import { useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { MAX_CUSTOM_CATEGORIES } from '@balance/schema';
import { CategoryTile } from '../../components/CategoryTile';
import { PageHeader } from '../../components/PageHeader';
import { PlusIcon, WalletIcon } from '../../components/icons';
import { builtInRows, groupRowMeta, monthBudgets, ownRows } from '../../features/categories/pages';
import { liveCategories } from '../../features/categories';
import { categoryVisual } from '../../features/categories/visual';
import { useExpenseScreenContext } from '../../features/expenses/state';
import { todayOf } from '../../features/settlements/actions';
import { t } from '../../i18n';
import { ArchivedList } from './ArchivedList';
import { BudgetSheet } from './BudgetSheet';
import { ButtonRow, Eyebrow, LinkRow, RowCard } from './CategoryRows';
import { categoryPath, NEW_CATEGORY_PATH } from './paths';
import '../../styles/categories.css';

/**
 * Categories (gap 97, board Categories): New in the header, then the group budget, the group's own
 * categories and the built-in ones, each a card of rows with a tile and a meta line. A row opens
 * its page; Whole group opens the group budget sheet (board CategoriesGroupBudget).
 */
export function Categories() {
  const ctx = useExpenseScreenContext();
  const c = t.categories;
  const p = c.pages;
  const location = useLocation();
  const [notice, setNotice] = useState<string | null>(
    () => (location.state as { notice?: string } | null)?.notice ?? null,
  );
  const [groupSheet, setGroupSheet] = useState(false);
  const state = ctx?.state;
  const budgets = useMemo(() => (state ? monthBudgets(state, todayOf(state)) : null), [state]);

  if (ctx === null || state === undefined || budgets === null) {
    return (
      <section aria-labelledby="screen-title">
        <PageHeader title={c.title} backTo="/more" />
        <p role="status" className="field__hint">
          {c.loading}
        </p>
      </section>
    );
  }

  const full = liveCategories(state).length >= MAX_CUSTOM_CATEGORIES;
  const own = ownRows(state, budgets);
  const tile = (id: string) => <CategoryTile visual={categoryVisual(state, id)} size="sheet" />;
  const groupRecord =
    budgets.group === null ? null : (state.budgets[budgets.group.budgetId] ?? null);

  return (
    <section aria-labelledby="screen-title" className="cat-page cat-page--list">
      <PageHeader
        title={c.title}
        backTo="/more"
        action={
          full ? null : (
            <Link to={NEW_CATEGORY_PATH} className="cat-page__new" aria-label={p.newLabel}>
              <PlusIcon className="icon" />
              {p.newCategory}
            </Link>
          )
        }
      />
      {notice !== null ? (
        <p role="status" className="notice notice--success cat-page__notice">
          {notice}
        </p>
      ) : null}

      <Eyebrow id="categories-group">{p.groupBudget}</Eyebrow>
      <RowCard labelledBy="categories-group">
        <ButtonRow
          lead={
            <span className="cat-tile" data-tone="group" data-size="sheet" aria-hidden="true">
              <WalletIcon className="cat-tile__icon" />
            </span>
          }
          name={p.wholeGroup}
          meta={groupRowMeta(budgets)}
          onClick={() => setGroupSheet(true)}
        />
      </RowCard>

      <Eyebrow id="categories-custom">{p.yourCategories}</Eyebrow>
      {own.length === 0 ? (
        <p className="cat-page__empty">{p.noOwn}</p>
      ) : (
        <RowCard labelledBy="categories-custom">
          {own.map((row) => (
            <LinkRow key={row.id} to={categoryPath(row.id)} lead={tile(row.id)} {...row} />
          ))}
        </RowCard>
      )}
      {full ? <p className="cat-page__hint">{c.limit(MAX_CUSTOM_CATEGORIES)}</p> : null}

      <Eyebrow id="categories-default">{p.builtIn}</Eyebrow>
      <RowCard labelledBy="categories-default">
        {builtInRows(state, budgets).map((row) => (
          <LinkRow key={row.id} to={categoryPath(row.id)} lead={tile(row.id)} {...row} />
        ))}
      </RowCard>
      <p className="cat-page__hint">{p.builtInHint}</p>

      <ArchivedList state={state} live={liveCategories(state)} />

      {groupSheet ? (
        <BudgetSheet
          who={{ groupId: ctx.groupId, memberId: ctx.memberId }}
          categoryId={null}
          name={p.wholeGroup}
          currency={budgets.currency}
          budget={groupRecord}
          spent={budgets.month.total}
          onDone={(message) => {
            setNotice(message);
            setGroupSheet(false);
          }}
          onClose={() => setGroupSheet(false)}
        />
      ) : null}
    </section>
  );
}
