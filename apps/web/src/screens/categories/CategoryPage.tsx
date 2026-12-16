import { SectionLabel } from '../../components/Card';
import { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from '../../app/router';
import type { ProjectionState } from '@balance/core';
import { categoryById, isSeedCategory, seedSubcategories } from '@balance/schema';
import { CategoryTile } from '../../components/CategoryTile';
import { PageHeader } from '../../components/PageHeader';
import { LoadingScreen } from '../../components/LoadingScreen';
import { PencilIcon, PlusIcon } from '../../components/icons';
import { liveSubcategories } from '../../features/categories';
import {
  budgetRowMeta,
  monthBudgets,
  spentThisMonth,
  type MonthBudgets,
} from '../../features/categories/pages';
import { categoryVisual } from '../../features/categories/visual';
import { formatAmount } from '../../features/currency/format';
import { useExpenseScreenContext } from '../../features/expenses/state';
import { todayOf } from '../../group/events';
import type { Who } from '../../group/queue';
import { t } from '../../i18n';
import { BudgetSheet, storedBudget } from './BudgetSheet';
import { CategoryEditor, type Editing } from './CategoryEditor';
import { ButtonRow, LinkRow, PlainRow, RowCard } from './CategoryRows';
import {
  CATEGORIES_PATH as LIST,
  categoryEditPath,
  categoryPath,
  NEW_CATEGORY_PATH,
} from './paths';
import '../../styles/categories.css';

/** What a category route shows. */
type Route =
  | { kind: 'editor'; editing: Editing }
  | { kind: 'detail'; id: string; name: string; own: boolean }
  | { kind: 'missing' };

/**
 * Routes of the category pages (gaps 97, 99, 102): New opens the editor; every top-level category
 * opens its page, and yours add Edit; your sub-categories open the editor directly.
 */
function routeOf(
  state: ProjectionState,
  categoryId: string,
  edit: boolean,
  parentId: string | null,
): Route {
  if (categoryId === 'new') return { kind: 'editor', editing: { kind: 'new', parentId } };
  const own = state.categories[categoryId];
  if (own !== undefined) {
    if (own.archived) return { kind: 'missing' };
    if (edit || own.data.parent_id !== undefined) {
      return { kind: 'editor', editing: { kind: 'edit', category: own } };
    }
    return { kind: 'detail', id: own.id, name: own.data.name, own: true };
  }
  const seed = categoryById(categoryId);
  if (edit || !isSeedCategory(categoryId) || seed.parent !== undefined) return { kind: 'missing' };
  return { kind: 'detail', id: seed.entityId, name: seed.label, own: false };
}

/** Where the editor returns: the parent's page for a sub-category or a new one inside a parent. */
function returnOf(editing: Editing): string {
  if (editing.kind === 'new') {
    return editing.parentId === null ? LIST : categoryPath(editing.parentId);
  }
  const parent = editing.category.data.parent_id;
  return parent === undefined ? categoryPath(editing.category.id) : categoryPath(parent);
}

export function CategoryPage() {
  const ctx = useExpenseScreenContext();
  const { categoryId = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const edit = location.pathname.endsWith('/edit');
  const c = t.categories;
  const state = ctx?.state;
  const budgets = useMemo(() => (state ? monthBudgets(state, todayOf(state)) : null), [state]);

  if (ctx === null || state === undefined || budgets === null) {
    return <LoadingScreen title={t.common.categories} backTo={LIST} text={c.loading} />;
  }
  const who = { groupId: ctx.groupId, memberId: ctx.memberId };
  const parentId = (location.state as { parentId?: string } | null)?.parentId ?? null;
  const route = routeOf(state, categoryId, edit, parentId);

  if (route.kind === 'missing') {
    return (
      <section aria-labelledby="screen-title">
        <PageHeader title={t.common.categories} backTo={LIST} />
        <p className="field__hint">{c.pages.notFound}</p>
      </section>
    );
  }
  if (route.kind === 'detail') {
    return <CategoryDetail state={state} who={who} budgets={budgets} {...route} />;
  }
  const editing = route.editing;
  const back = returnOf(editing);
  return (
    <section aria-labelledby="screen-title" className="cat-page">
      <PageHeader
        title={editing.kind === 'edit' ? editing.category.data.name : t.common.newCategory}
        backTo={back}
      />
      <CategoryEditor
        key={categoryId}
        state={state}
        who={who}
        budgets={budgets}
        editing={editing}
        onDone={(notice, deleted) => void navigate(deleted ? LIST : back, { state: { notice } })}
      />
    </section>
  );
}

/**
 * A top-level category (boards CategoryDetail, CategoryDetailYours): its tile and this month's
 * spending, the Monthly budget row that opens the budget sheet, then its sub-categories (the
 * built-in ones fixed, yours opening the editor) and Add a sub-category. Yours have Edit in the
 * header.
 */
function CategoryDetail({
  state,
  who,
  id,
  name,
  own,
  budgets,
}: {
  state: ProjectionState;
  who: Who;
  id: string;
  name: string;
  own: boolean;
  budgets: MonthBudgets;
}) {
  const p = t.categories.pages;
  const location = useLocation();
  const [sheet, setSheet] = useState(false);
  const [notice, setNotice] = useState<string | null>(
    () => (location.state as { notice?: string } | null)?.notice ?? null,
  );
  const spent = spentThisMonth(state, budgets, id);
  const line = budgets.byCategory.get(id);
  const record = line === undefined ? null : (state.budgets[line.budgetId] ?? null);
  const tile = (sub: string) => <CategoryTile visual={categoryVisual(state, sub)} size="sheet" />;
  const seeds = own ? [] : seedSubcategories(categoryById(id).id);
  const yours = liveSubcategories(state, id);
  const shown = formatAmount(Math.max(0, spent), budgets.currency);

  return (
    <section aria-labelledby="screen-title" className="cat-page">
      <PageHeader
        title={name}
        backTo={LIST}
        action={
          own ? (
            <Link
              to={categoryEditPath(id)}
              className="page-header__pill"
              aria-label={p.editLabel(name)}
            >
              <PencilIcon className="icon" />
              {t.common.edit}
            </Link>
          ) : null
        }
      />
      {notice !== null ? (
        <p role="status" className="notice notice--success cat-page__notice">
          {notice}
        </p>
      ) : null}
      <div className="cat-page__head">
        <CategoryTile visual={categoryVisual(state, id)} size="hero" />
        <span className="cat-page__text">
          <span className="cat-page__title">{name}</span>
          <span className="cat-page__meta">{own ? p.yoursLine(shown) : p.builtInLine(shown)}</span>
        </span>
      </div>

      <SectionLabel id="category-budget">{p.budgetHeading}</SectionLabel>
      <RowCard labelledBy="category-budget">
        <ButtonRow
          name={p.monthlyBudget}
          meta={budgetRowMeta(line, budgets.currency)}
          onClick={() => setSheet(true)}
        />
      </RowCard>

      <SectionLabel id="category-subs">{p.subsHeading}</SectionLabel>
      <div className="cat-page__card cat-page__card--subs">
        {seeds.length + yours.length === 0 ? null : (
          <ul className="cat-page__rows" aria-labelledby="category-subs">
            {seeds.map((sub) => (
              <PlainRow
                key={sub.id}
                lead={tile(sub.entityId)}
                name={sub.label}
                meta={p.subBuiltIn}
              />
            ))}
            {yours.map((sub) => (
              <LinkRow
                key={sub.id}
                to={categoryPath(sub.id)}
                lead={tile(sub.id)}
                name={sub.data.name}
                meta={p.yours}
              />
            ))}
          </ul>
        )}
        <Link
          to={NEW_CATEGORY_PATH}
          state={{ parentId: id }}
          className="cat-page__add"
          aria-label={t.categories.addSubTo(name)}
        >
          <PlusIcon className="icon" />
          {t.categories.addSub}
        </Link>
      </div>
      <p className="cat-page__hint">{p.subsHint(name)}</p>

      {sheet ? (
        <BudgetSheet
          group={false}
          name={name}
          currency={budgets.currency}
          target={storedBudget(who, id, record)}
          spent={spent}
          onDone={(message) => {
            setNotice(message);
            setSheet(false);
          }}
          onClose={() => setSheet(false)}
        />
      ) : null}
    </section>
  );
}
