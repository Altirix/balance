import { SectionLabel } from '../../components/Card';
import { useMemo, useState } from 'react';
import { Link, useLocation } from '../../app/router';
import { MAX_CUSTOM_CATEGORIES } from '@balance/schema';
import { CategoryTile } from '../../components/CategoryTile';
import { PageHeader } from '../../components/PageHeader';
import { LoadingScreen } from '../../components/LoadingScreen';
import { PlusIcon, WalletIcon } from '../../components/icons';
import { builtInRows, groupRowMeta, monthBudgets, ownRows } from '../../features/categories/pages';
import { liveCategories } from '../../features/categories';
import { categoryVisual } from '../../features/categories/visual';
import { useExpenseScreenContext } from '../../features/expenses/state';
import { todayOf } from '../../group/events';
import { t } from '../../i18n';
import { DeletedList } from './DeletedList';
import { BudgetSheet, storedBudget } from './BudgetSheet';
import { ButtonRow, LinkRow, RowCard } from './CategoryRows';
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
    return <LoadingScreen title={t.common.categories} backTo="/more" text={c.loading} />;
  }

  const count = liveCategories(state).length;
  const full = count >= MAX_CUSTOM_CATEGORIES;
  const who = { groupId: ctx.groupId, memberId: ctx.memberId };
  const own = ownRows(state, budgets);
  const tile = (id: string) => <CategoryTile visual={categoryVisual(state, id)} size="sheet" />;
  const groupRecord =
    budgets.group === null ? null : (state.budgets[budgets.group.budgetId] ?? null);

  return (
    <section aria-labelledby="screen-title" className="cat-page cat-page--list">
      <PageHeader
        title={t.common.categories}
        backTo="/more"
        action={
          full ? (
            <span
              className="icon-button icon-button--framed header-add"
              role="img"
              aria-disabled="true"
              aria-label={t.common.newCategory}
            >
              <PlusIcon className="icon" />
            </span>
          ) : (
            <Link
              to={NEW_CATEGORY_PATH}
              className="icon-button icon-button--framed header-add"
              aria-label={t.common.newCategory}
            >
              <PlusIcon className="icon" />
            </Link>
          )
        }
      />
      {notice !== null ? (
        <p role="status" className="notice notice--success cat-page__notice">
          {notice}
        </p>
      ) : null}

      <SectionLabel id="categories-group">{t.common.groupBudget}</SectionLabel>
      <RowCard labelledBy="categories-group">
        <ButtonRow
          lead={
            <span className="cat-tile" data-tone="group" data-size="sheet" aria-hidden="true">
              <WalletIcon className="cat-tile__icon" />
            </span>
          }
          name={t.common.wholeGroup}
          meta={groupRowMeta(budgets)}
          onClick={() => setGroupSheet(true)}
        />
      </RowCard>

      <SectionLabel id="categories-custom">
        {full ? p.limitHeading(count, MAX_CUSTOM_CATEGORIES) : p.yourCategories}
      </SectionLabel>
      {own.length === 0 ? (
        <div className="split-card">
          <p className="empty-line">{p.noOwn}</p>
        </div>
      ) : (
        <RowCard labelledBy="categories-custom">
          {own.map((row) => (
            <LinkRow key={row.id} to={categoryPath(row.id)} lead={tile(row.id)} {...row} />
          ))}
        </RowCard>
      )}
      {full ? (
        <p className="cat-page__limit" role="note">
          {p.limitNote(MAX_CUSTOM_CATEGORIES)}
        </p>
      ) : null}

      <SectionLabel id="categories-default">{p.builtIn}</SectionLabel>
      <RowCard labelledBy="categories-default">
        {builtInRows(state, budgets).map((row) => (
          <LinkRow key={row.id} to={categoryPath(row.id)} lead={tile(row.id)} {...row} />
        ))}
      </RowCard>
      <p className="cat-page__hint">{p.builtInHint}</p>

      <DeletedList state={state} who={who} onNotice={setNotice} />

      {groupSheet ? (
        <BudgetSheet
          group
          name={t.common.wholeGroup}
          currency={budgets.currency}
          target={storedBudget(who, null, groupRecord)}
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
