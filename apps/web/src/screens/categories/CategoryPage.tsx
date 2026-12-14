import { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import type { ProjectionState } from '@balance/core';
import { categoryById, isSeedCategory, seedSubcategories } from '@balance/schema';
import { CategoryTile } from '../../components/CategoryTile';
import { PageHeader } from '../../components/PageHeader';
import { PlusIcon } from '../../components/icons';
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
import { todayOf } from '../../features/settlements/actions';
import type { Who } from '../../group/queue';
import { t } from '../../i18n';
import { BudgetSheet } from './BudgetSheet';
import { CATEGORIES_PATH as LIST, categoryPath, NEW_CATEGORY_PATH } from './paths';
import { CategoryForm, type Editing } from './CategoryForm';
import { ButtonRow, Eyebrow, LinkRow, PlainRow, RowCard } from './CategoryRows';
import '../../styles/categories.css';

/**
 * The page of one category (gap 97). A built-in top-level category shows CategoryDetail; the
 * group's own categories and New still use the older form until CategoryEdit is settled (gaps
 * 99–103).
 */
export function CategoryPage() {
  const ctx = useExpenseScreenContext();
  const { categoryId = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const c = t.categories;
  const state = ctx?.state;
  const budgets = useMemo(() => (state ? monthBudgets(state, todayOf(state)) : null), [state]);

  if (ctx === null || state === undefined || budgets === null) {
    return (
      <section aria-labelledby="screen-title">
        <PageHeader title={c.title} backTo={LIST} />
        <p role="status" className="field__hint">
          {c.loading}
        </p>
      </section>
    );
  }
  const who = { groupId: ctx.groupId, memberId: ctx.memberId };
  const done = (notice: string) => void navigate(LIST, { state: { notice } });

  if (categoryId === 'new') {
    const parentId = (location.state as { parentId?: string } | null)?.parentId ?? null;
    return <FormPage state={state} who={who} editing={{ kind: 'new', parentId }} onDone={done} />;
  }
  const own = state.categories[categoryId];
  if (own !== undefined && !own.archived) {
    return (
      <FormPage state={state} who={who} editing={{ kind: 'edit', category: own }} onDone={done} />
    );
  }
  const seed = categoryById(categoryId);
  if (!isSeedCategory(categoryId) || seed.parent !== undefined) {
    return (
      <section aria-labelledby="screen-title">
        <PageHeader title={c.title} backTo={LIST} />
        <p className="field__hint">{c.pages.notFound}</p>
      </section>
    );
  }
  return <CategoryDetail state={state} who={who} id={seed.entityId} budgets={budgets} />;
}

/** The older category form on a page of its own, until CategoryEdit is drawn in full. */
function FormPage({
  state,
  who,
  editing,
  onDone,
}: {
  state: ProjectionState;
  who: Who;
  editing: NonNullable<Editing>;
  onDone: (notice: string) => void;
}) {
  const c = t.categories;
  const navigate = useNavigate();
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const title = editing.kind === 'edit' ? editing.category.data.name : c.addHeading;
  return (
    <section aria-labelledby="screen-title" className="stack cat-page">
      <PageHeader title={title} backTo={LIST} />
      {notice !== null ? (
        <p role="status" className="notice">
          {notice}
        </p>
      ) : null}
      {failed ? (
        <p role="alert" className="notice notice--error">
          {c.errorFailed}
        </p>
      ) : null}
      <CategoryForm
        state={state}
        who={who}
        editing={editing}
        onDone={onDone}
        onFailed={setFailed}
        onNotice={setNotice}
        onCancel={() => void navigate(LIST)}
      />
    </section>
  );
}

/**
 * A built-in category (board CategoryDetail): its tile, "built in · €15.60 this month", the
 * Monthly budget row that opens the budget sheet, then its sub-categories (the built-in ones
 * fixed, the group's own opening their page) and Add a sub-category.
 */
function CategoryDetail({
  state,
  who,
  id,
  budgets,
}: {
  state: ProjectionState;
  who: Who;
  id: string;
  budgets: MonthBudgets;
}) {
  const p = t.categories.pages;
  const seed = categoryById(id);
  const [sheet, setSheet] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const spent = spentThisMonth(state, budgets, id);
  const line = budgets.byCategory.get(id);
  const record = line === undefined ? null : (state.budgets[line.budgetId] ?? null);
  const tile = (sub: string) => <CategoryTile visual={categoryVisual(state, sub)} size="sheet" />;

  return (
    <section aria-labelledby="screen-title" className="cat-page">
      <PageHeader title={seed.label} backTo={LIST} />
      {notice !== null ? (
        <p role="status" className="notice notice--success cat-page__notice">
          {notice}
        </p>
      ) : null}
      <div className="cat-page__head">
        <CategoryTile visual={categoryVisual(state, id)} size="hero" />
        <span className="cat-page__text">
          <span className="cat-page__title">{seed.label}</span>
          <span className="cat-page__meta">
            {p.builtInLine(formatAmount(Math.max(0, spent), budgets.currency))}
          </span>
        </span>
      </div>

      <Eyebrow id="category-budget">{p.budgetHeading}</Eyebrow>
      <RowCard labelledBy="category-budget">
        <ButtonRow
          name={p.monthlyBudget}
          meta={budgetRowMeta(line, budgets.currency)}
          onClick={() => setSheet(true)}
        />
      </RowCard>

      <Eyebrow id="category-subs">{p.subsHeading}</Eyebrow>
      <div className="cat-page__card cat-page__card--subs">
        <ul className="cat-page__rows" aria-labelledby="category-subs">
          {seedSubcategories(seed.id).map((sub) => (
            <PlainRow key={sub.id} lead={tile(sub.entityId)} name={sub.label} meta={p.subBuiltIn} />
          ))}
          {liveSubcategories(state, id).map((sub) => (
            <LinkRow
              key={sub.id}
              to={categoryPath(sub.id)}
              lead={tile(sub.id)}
              name={sub.data.name}
              meta={p.yours}
            />
          ))}
        </ul>
        <Link
          to={NEW_CATEGORY_PATH}
          state={{ parentId: id }}
          className="cat-page__add"
          aria-label={t.categories.addSubTo(seed.label)}
        >
          <PlusIcon className="icon" />
          {t.categories.addSub}
        </Link>
      </div>
      <p className="cat-page__hint">{p.subsHint(seed.label)}</p>

      {sheet ? (
        <BudgetSheet
          who={who}
          categoryId={id}
          name={seed.label}
          currency={budgets.currency}
          budget={record}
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
