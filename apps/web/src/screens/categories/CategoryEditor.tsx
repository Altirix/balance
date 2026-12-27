import { FormFooter } from '../../components/FormFooter';
import { Rows, SectionLabel } from '../../components/Card';
import { useRef, useState, type RefObject } from 'react';
import { hasSubcategories, type CategoryRecord, type ProjectionState } from '@balance/core';
import { CategoryId, MAX_CATEGORY_NAME_LENGTH, newId, normalizeLabel } from '@balance/schema';
import { CategoryTile } from '../../components/CategoryTile';
import { ChevronRightIcon } from '../../components/icons';
import { setBudget, type BudgetTarget } from '../../features/budget';
import {
  archiveCategory,
  categoryIconValue,
  categoryNameProblem,
  createCategory,
  liveSubcategories,
  parentChoices,
  updateCategory,
  type Who,
} from '../../features/categories';
import {
  budgetRowMeta,
  budgetTargetOf,
  spentThisMonth,
  type MonthBudgets,
} from '../../features/categories/pages';
import {
  categoryVisual,
  draftVisual,
  UNCHOSEN_VISUAL,
  type CategoryVisual,
} from '../../components/category-visual';
import { categoryDisplay } from '../../features/expenses/list';
import { formatAmount } from '../../components/money';
import { t } from '../../i18n';
import { BudgetSheet } from './BudgetSheet';
import { CategoryChooser, nameErrorOf } from './CategoryChooser';
import { CatRow, RowCard } from './CategoryRows';
import { IconGrid } from './IconGrid';

import { notSaved, useSubmit } from '../../components/useSubmit';
import { FieldProblems, problemsOf } from '../../components/FieldRow';
import { TextRow } from '../../components/form/DetailsCard';
import '../../styles/details-card.css';

const NAME_ID = 'category-name';

/** A new category (inside `parentId` when set), or one of the group's. */
export type Editing =
  /** `name`: a new top-level category named in the picker's search. */
  | { kind: 'new'; parentId: string | null; name?: string }
  | { kind: 'edit'; category: CategoryRecord };

interface CategoryEditorProps {
  state: ProjectionState;
  who: Who;
  budgets: MonthBudgets;
  editing: Editing;
  /** The editor closes with this notice; `id` is the saved category's (none after a delete). */
  /** `parent`: for an edit, the saved parent (null at the top level), to return to its page. */
  onDone: (notice: string, deleted: boolean, id?: string, parent?: string | null) => void;
}

/**
 * `parent` is a chosen category, `top` the name of a new top-level one (at most one of the two),
 * and `name` the typed line: the sub-category, or the name of one of yours at the top level.
 */
interface Draft {
  parent: string;
  top: string;
  name: string;
  icon: string;
}

/**
 * The category editor (boards CategoryEdit, CategoryNew; card-reuse sheet 17): the category
 * (picked or added by name in the category sheet) and an optional sub-category typed in place,
 * then the icons, the monthly budget, and Delete and Save, or Create.
 */
export function CategoryEditor({ state, who, budgets, editing, onDone }: CategoryEditorProps) {
  const c = t.categories;
  const own = editing.kind === 'edit' ? editing.category : null;
  // New categories get their IDs now, so the tiles show the tone they will have.
  const [ids] = useState(() => ({ top: own?.id ?? newId(), sub: own?.id ?? newId() }));
  const [draft, setDraft] = useState<Draft>(() => firstDraft(editing));
  const [sheet, setSheet] = useState<'budget' | 'category' | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  const pickRef = useRef<HTMLButtonElement>(null);
  const change = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  const ownTop = own !== null && draft.parent === '';
  // A category with sub-categories stays at the top level: one level only (I27).
  const locked = own !== null && hasSubcategories(state, own.id);
  const problem = draftProblem(state, own, draft);
  const visual = iconVisual(state, ids, ownTop, draft);
  const { target, meta: budgetMeta } = budgetOf(state, who, budgets, own, pending, setPending);

  const saving = useSubmit(notSaved, () => {
    if (problem.choose) return pickRef;
    if (problem.name !== null) return NAME_ID;
    return async () => {
      const done = await persist(who, own, ids, draft, pending);
      onDone(done.notice, false, done.id, done.parent);
    };
  });
  const { attempted } = saving;
  const nameError = !attempted && draft.name === '' ? null : problem.name;

  function remove(category: CategoryRecord) {
    saving.run(async () => {
      await archiveCategory(who, category);
      onDone(c.editor.deletedNotice(category.data.name), true);
    });
  }

  return (
    <form className="cat-editor" onSubmit={saving.onSubmit} noValidate>
      <div className="split-card split-card--roomy-top cat-editor__card">
        <Rows>
          <PickLine
            pickRef={pickRef}
            state={state}
            draft={draft}
            topVisual={draftVisual(state, ids.top, '', draft.icon)}
            own={own === null ? null : { locked }}
            missing={attempted && problem.choose}
            onPick={() => setSheet('category')}
          />
          <TextRow
            id={NAME_ID}
            label={ownTop ? t.common.name : c.editor.subName}
            value={draft.name}
            maxLength={MAX_CATEGORY_NAME_LENGTH}
            placeholder={ownTop ? c.editor.namePlaceholder : c.editor.subPlaceholder}
            ask={t.common.ask.name}
            error={nameError}
            onChange={(name) => change({ name })}
          />
        </Rows>
      </div>
      <FieldProblems
        problems={problemsOf([{ id: NAME_ID, value: draft.name, error: nameError }])}
      />

      <p id="category-icon-label" className="cat-editor__label">
        {c.icon}
      </p>
      <IconGrid value={draft.icon} onChange={(icon) => change({ icon })} tone={visual.tone} />

      <SectionLabel id="category-editor-budget">{c.pages.budgetHeading}</SectionLabel>
      <RowCard labelledBy="category-editor-budget">
        <CatRow name={c.pages.monthlyBudget} meta={budgetMeta} onClick={() => setSheet('budget')} />
      </RowCard>

      <EditorActions
        own={own}
        create={createLabel(draft)}
        busy={saving.busy || problem.empty}
        problem={saving.problem && t.common.changeNotSaved}
        question={own === null ? '' : deleteQuestion(state, own)}
        onDelete={remove}
      />

      {sheet === 'budget' ? (
        <BudgetSheet
          group={false}
          name={draft.top || draft.name.trim() || t.common.newCategory}
          currency={budgets.currency}
          target={target}
          spent={own === null ? 0 : spentThisMonth(state, budgets, own.id)}
          onDone={() => setSheet(null)}
          onClose={() => setSheet(null)}
        />
      ) : null}
      {sheet === 'category' ? (
        <CategoryChooser
          state={state}
          options={parentChoices(state, own?.id ?? null)}
          allowNew={own === null}
          topLevel={own !== null && !ownTop}
          returnRef={pickRef}
          onClose={() => setSheet(null)}
          onPick={(parent) => {
            change({ parent, top: '' });
            setSheet(null);
          }}
          onNew={(top) => {
            change({ parent: '', top: normalizeLabel(top) });
            setSheet(null);
          }}
        />
      ) : null}
    </form>
  );
}

function firstDraft(editing: Editing): Draft {
  if (editing.kind === 'edit') {
    const d = editing.category.data;
    return { parent: d.parent_id ?? '', top: '', name: d.name, icon: d.icon ?? '' };
  }
  return { parent: editing.parentId ?? '', top: editing.name ?? '', name: '', icon: '' };
}

/** No category chosen yet, a bad typed name, or nothing typed to create (the button is off). */
function draftProblem(state: ProjectionState, own: CategoryRecord | null, draft: Draft) {
  const typed = draft.name.trim();
  const sameAsTop = draft.top !== '' && typed.toLocaleLowerCase() === draft.top.toLocaleLowerCase();
  const name =
    own === null && typed === ''
      ? null
      : sameAsTop
        ? t.categories.errorDuplicate
        : nameErrorOf(categoryNameProblem(draft.name, state, own?.id ?? null));
  return {
    choose: own === null && draft.parent === '' && draft.top === '',
    empty: own === null && draft.parent !== '' && typed === '',
    name,
  };
}

/** The tile the icon grid tints: the category the icon and budget go to. */
function iconVisual(
  state: ProjectionState,
  ids: { top: string; sub: string },
  ownTop: boolean,
  draft: Draft,
): CategoryVisual {
  if (ownTop || draft.top !== '') return draftVisual(state, ids.top, '', draft.icon);
  if (draft.parent === '') {
    return { ...draftVisual(state, ids.top, '', draft.icon), tone: UNCHOSEN_VISUAL.tone };
  }
  return draftVisual(state, ids.sub, draft.parent, draft.icon);
}

/** Create category, Create sub-category, or Create both. */
function createLabel(draft: Draft): string {
  const e = t.categories.editor;
  if (draft.top === '') return draft.parent === '' ? e.create : e.createSub;
  return draft.name.trim() === '' ? e.create : e.createBoth;
}

/**
 * Creates or updates the category; returns the notice and its ID. "Create both" makes a new top-level category
 * and a sub-category inside it, the icon on both and the budget on the top-level one.
 */
async function persist(
  who: Who,
  own: CategoryRecord | null,
  ids: { top: string; sub: string },
  draft: Draft,
  pending: number | null,
): Promise<{ notice: string; id: string; parent?: string | null }> {
  const c = t.categories;
  const icon = categoryIconValue(draft.icon);
  const name = normalizeLabel(draft.name);
  const inside = (parent: string) => (parent === '' ? {} : { parent_id: CategoryId.parse(parent) });
  if (own !== null) {
    await updateCategory(who, own, { name, icon, ...inside(draft.parent) });
    return { notice: c.saved(name), id: own.id, parent: draft.parent === '' ? null : draft.parent };
  }
  let parent = draft.parent;
  if (draft.top !== '') {
    parent = await createCategory(who, { name: draft.top, icon }, ids.top);
  }
  const id =
    name === '' ? parent : await createCategory(who, { name, icon, ...inside(parent) }, ids.sub);
  if (pending !== null) await setBudget(who, draft.top !== '' ? parent : id, pending);
  return { notice: c.added(name || draft.top), id };
}

/** The stored budget of a category, or for a new one the amount it gets once created. */
function budgetOf(
  state: ProjectionState,
  who: Who,
  budgets: MonthBudgets,
  own: CategoryRecord | null,
  pending: number | null,
  setPending: (amount: number | null) => void,
): { target: BudgetTarget; meta: string } {
  const p = t.categories.pages;
  if (own === null) {
    return {
      target: {
        amount: pending,
        save: async (amount) => setPending(amount),
        remove: pending === null ? null : async () => setPending(null),
      },
      meta: pending === null ? p.notSet : p.aMonth(formatAmount(pending, budgets.currency)),
    };
  }
  return {
    target: budgetTargetOf(who, state, budgets, own.id),
    meta: budgetRowMeta(budgets.byCategory.get(own.id), budgets.currency),
  };
}

/** The chosen category, a new one by name, or "Choose a category": opens the category sheet. */
function PickLine(props: {
  pickRef: RefObject<HTMLButtonElement | null>;
  state: ProjectionState;
  draft: Draft;
  topVisual: CategoryVisual;
  /** Editing one of yours: at the top level, the line moves it inside another, unless `locked`. */
  own: { locked: boolean } | null;
  missing: boolean;
  onPick: () => void;
}) {
  const e = t.categories.editor;
  const { parent, top } = props.draft;
  const label = parent === '' ? top : categoryDisplay(props.state, parent).label;
  const [visual, title, meta] =
    parent !== ''
      ? [categoryVisual(props.state, parent), label, e.colourOf(label)]
      : props.own !== null
        ? [
            props.topVisual,
            e.topLevel,
            props.own.locked ? t.categories.parentLocked : e.topLevelMeta,
          ]
        : top !== ''
          ? [props.topVisual, top, e.newMeta]
          : [UNCHOSEN_VISUAL, e.choose, null];
  return (
    <li className="split-line">
      <button
        ref={props.pickRef}
        type="button"
        className="cat-editor__pick"
        disabled={props.own?.locked === true}
        aria-describedby={props.missing ? 'category-choose-error' : undefined}
        onClick={props.onPick}
      >
        <CategoryTile visual={visual} />
        <span className="cat-page__text">
          <span className="cat-page__title">{title}</span>
          {meta === null ? null : <span className="text-meta cat-page__meta">{meta}</span>}
        </span>
        {props.own?.locked === true ? null : <ChevronRightIcon className="cat-page__chevron" />}
      </button>
      {props.missing ? (
        <span id="category-choose-error" className="field__error">
          {e.chooseError}
        </span>
      ) : null}
    </li>
  );
}

/** Delete (asked once; Deleted can restore it, gap 103) and Save, or Create … for a new one. */
function EditorActions(props: {
  own: CategoryRecord | null;
  create: string;
  busy: boolean;
  /** A save or delete that failed. */
  problem: string | null;
  question: string;
  onDelete: (category: CategoryRecord) => void;
}) {
  const e = t.categories.editor;
  const [confirm, setConfirm] = useState(false);
  const own = props.own;
  if (own === null)
    return (
      <FormFooter problem={props.problem}>
        <button type="submit" className="button button--block" disabled={props.busy}>
          {props.create}
        </button>
      </FormFooter>
    );
  if (confirm)
    return (
      <FormFooter summary={props.question} problem={props.problem}>
        <div className="button-row button-row--fill" role="group" aria-label={props.question}>
          <button
            type="button"
            className="button button--secondary"
            onClick={() => setConfirm(false)}
          >
            {t.common.keepIt}
          </button>
          <button
            type="button"
            className="button button--danger"
            disabled={props.busy}
            onClick={() => props.onDelete(own)}
          >
            {e.confirmYes}
          </button>
        </div>
      </FormFooter>
    );
  return (
    <FormFooter problem={props.problem}>
      <div className="button-row button-row--fill">
        <button
          type="button"
          className="button button--secondary button--delete"
          aria-label={e.deleteLabel(own.data.name)}
          onClick={() => setConfirm(true)}
        >
          {t.common.delete}
        </button>
        <button type="submit" className="button" disabled={props.busy}>
          {t.common.save}
        </button>
      </div>
    </FormFooter>
  );
}

/** The delete question: a parent says its sub-categories go with it. */
function deleteQuestion(state: ProjectionState, category: CategoryRecord): string {
  const e = t.categories.editor;
  const name = category.data.name;
  return liveSubcategories(state, category.id).length > 0
    ? e.confirmDeleteParent(name)
    : e.confirmDelete(name);
}
