import { SectionLabel } from '../../components/Card';
import { useRef, useState, type FormEvent, type RefObject } from 'react';
import { hasSubcategories, type CategoryRecord, type ProjectionState } from '@balance/core';
import { CategoryId, MAX_CATEGORY_NAME_LENGTH, newId, normalizeLabel } from '@balance/schema';
import { Rows } from '../../components/Card';
import { CategoryTile } from '../../components/CategoryTile';
import { ChevronRightIcon } from '../../components/icons';
import { setBudget } from '../../features/budget';
import {
  archiveCategory,
  categoryIconValue,
  categoryNameProblem,
  createCategory,
  liveSubcategories,
  parentChoices,
  updateCategory,
} from '../../features/categories';
import { budgetRowMeta, spentThisMonth, type MonthBudgets } from '../../features/categories/pages';
import {
  categoryVisual,
  draftVisual,
  UNCHOSEN_VISUAL,
  type CategoryVisual,
} from '../../features/categories/visual';
import { categoryDisplay } from '../../features/expenses/view';
import { formatAmount } from '../../features/currency/format';
import type { Who } from '../../group/queue';
import { t } from '../../i18n';
import { BudgetSheet, storedBudget, type BudgetTarget } from './BudgetSheet';
import { CategoryChooser } from './CategoryChooser';
import { ButtonRow, RowCard } from './CategoryRows';
import { IconGrid } from './IconGrid';
import { nameErrorOf } from './name-error';
import { Notice } from '../../components/Notice';
import '../../styles/details-card.css';

/** What the editor edits: a new category (inside `parentId` when set), or one of the group's. */
export type Editing =
  | {
      kind: 'new';
      parentId: string | null;
      /** Filled in from the picker's search: the name of a new top-level category. */ name?: string;
    }
  | { kind: 'edit'; category: CategoryRecord };

interface CategoryEditorProps {
  state: ProjectionState;
  who: Who;
  budgets: MonthBudgets;
  editing: Editing;
  /** Saved, created or deleted: the editor closes with this notice. `id` is the category's (not after a delete). */
  onDone: (notice: string, deleted: boolean, id?: string) => void;
}

/**
 * The fields of the Category card (card-reuse sheet 17). `parent` is a chosen category, `top` the
 * name of a new top-level one (at most one of the two), and `name` the typed line: the
 * sub-category, or the name of one of yours at the top level.
 */
interface Draft {
  parent: string;
  top: string;
  name: string;
  icon: string;
}

/**
 * The category editor (boards CategoryEdit, CategoryNew; card-reuse sheet 17): one Category card.
 * Its first line is the category, picked in the category sheet or added there by name; its second
 * line is an optional sub-category typed in place. One of yours at the top level is renamed on the
 * first line instead. Then the 32 icons, the monthly budget, and Delete and Save, or Create.
 */
export function CategoryEditor({ state, who, budgets, editing, onDone }: CategoryEditorProps) {
  const c = t.categories;
  const own = editing.kind === 'edit' ? editing.category : null;
  // New categories get their IDs now, so the tiles show the tone they will have.
  const [ids] = useState(() => ({ top: own?.id ?? newId(), sub: own?.id ?? newId() }));
  const [draft, setDraft] = useState<Draft>(() => firstDraft(editing));
  const [attempted, setAttempted] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<'budget' | 'category' | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  const [confirm, setConfirm] = useState(false);
  const pickRef = useRef<HTMLButtonElement>(null);
  const change = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  const ownTop = own !== null && draft.parent === '';
  // A category with sub-categories stays at the top level: one level only (I27).
  const locked = own !== null && hasSubcategories(state, own.id);
  const problem = draftProblem(state, own, draft);
  const nameError = !attempted && draft.name === '' ? null : problem.name;
  const visual = iconVisual(state, ids, ownTop, draft);
  const { target, meta: budgetMeta } = budgetOf(state, who, budgets, own, pending, setPending);

  async function save(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    if (problem.choose) return pickRef.current?.focus();
    if (problem.name !== null) return document.getElementById('category-name')?.focus();
    setBusy(true);
    setFailed(false);
    try {
      const done = await persist(who, own, ids, draft, pending);
      onDone(done.notice, false, done.id);
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <form className="cat-editor" onSubmit={(ev) => void save(ev)} noValidate>
      <div className="split-card cat-editor__card">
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
          <NameLine
            label={ownTop ? t.common.name : c.editor.subName}
            placeholder={ownTop ? c.editor.namePlaceholder : c.editor.subPlaceholder}
            {...{ draft, change, nameError }}
          />
        </Rows>
      </div>

      <p id="category-icon-label" className="cat-editor__label">
        {c.icon}
      </p>
      <IconGrid value={draft.icon} onChange={(icon) => change({ icon })} tone={visual.tone} />

      <SectionLabel id="category-editor-budget">{c.pages.budgetHeading}</SectionLabel>
      <RowCard labelledBy="category-editor-budget">
        <ButtonRow
          name={c.pages.monthlyBudget}
          meta={budgetMeta}
          onClick={() => setSheet('budget')}
        />
      </RowCard>

      <Notice tone="error" role="alert" className="cat-editor__failed">
        {failed && t.common.changeNotSaved}
      </Notice>
      {own !== null && confirm ? (
        <DeleteConfirm
          state={state}
          who={who}
          category={own}
          onDone={onDone}
          onFailed={() => setFailed(true)}
          onKeep={() => setConfirm(false)}
        />
      ) : (
        <EditorActions
          own={own}
          create={createLabel(draft)}
          busy={busy || problem.empty}
          onDelete={() => setConfirm(true)}
        />
      )}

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

/**
 * What stops a save: no category chosen yet (`choose`), a bad typed name, or a chosen category
 * with no sub-category typed (`empty`: nothing to create, so the button is off).
 */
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

/** Create category, Create sub-category (inside a chosen category), or Create both. */
function createLabel(draft: Draft): string {
  const e = t.categories.editor;
  if (draft.top === '') return draft.parent === '' ? e.create : e.createSub;
  return draft.name.trim() === '' ? e.create : e.createBoth;
}

/**
 * Creates or updates the category. A new top-level category and a sub-category inside it are made
 * together ("Create both"); the icon and the budget go to the new top-level one, and the
 * sub-category shows the same icon. Returns the notice and the category to open.
 */
async function persist(
  who: Who,
  own: CategoryRecord | null,
  ids: { top: string; sub: string },
  draft: Draft,
  pending: number | null,
): Promise<{ notice: string; id: string }> {
  const c = t.categories;
  const icon = categoryIconValue(draft.icon);
  const name = normalizeLabel(draft.name);
  const inside = (parent: string) => (parent === '' ? {} : { parent_id: CategoryId.parse(parent) });
  if (own !== null) {
    await updateCategory(who, own, { name, icon, ...inside(draft.parent) });
    return { notice: c.saved(name), id: own.id };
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

/**
 * The budget the editor's row and sheet change: the stored one of a category, or for a new one
 * the amount it will get once it is created.
 */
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
  const line = budgets.byCategory.get(own.id);
  const record = line === undefined ? null : (state.budgets[line.budgetId] ?? null);
  return { target: storedBudget(who, own.id, record), meta: budgetRowMeta(line, budgets.currency) };
}

/**
 * The card's first line: the chosen category, a new one by name, or "Choose a category". A tap
 * opens the category sheet.
 */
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
          : [UNCHOSEN_VISUAL, e.choose, e.chooseHint];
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
          <span className="cat-page__meta">{meta}</span>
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

/** A name typed in place: the sub-category, or the name of one of yours at the top level. */
function NameLine(props: {
  label: string;
  placeholder: string;
  draft: Draft;
  change: (patch: Partial<Draft>) => void;
  nameError: string | null;
}) {
  const { nameError } = props;
  return (
    <>
      <li className="split-line details-card__row">
        <label className="split-line__name" htmlFor="category-name">
          {props.label}
        </label>
        <input
          id="category-name"
          className="details-card__input"
          value={props.draft.name}
          placeholder={props.placeholder}
          autoComplete="off"
          maxLength={MAX_CATEGORY_NAME_LENGTH}
          aria-invalid={nameError === null ? undefined : true}
          aria-describedby={nameError === null ? undefined : 'category-name-error'}
          onChange={(ev) => props.change({ name: ev.target.value })}
        />
      </li>
      {nameError === null ? null : (
        <li id="category-name-error" className="field__error details-card__error">
          {nameError}
        </li>
      )}
    </>
  );
}

/** Delete and Save for one of yours, Create … for a new one. */
function EditorActions(props: {
  own: CategoryRecord | null;
  create: string;
  busy: boolean;
  onDelete: () => void;
}) {
  const e = t.categories.editor;
  return (
    <div className="cat-editor__actions">
      {props.own === null ? null : (
        <button
          type="button"
          className="budget-sheet__remove"
          aria-label={e.deleteLabel(props.own.data.name)}
          onClick={props.onDelete}
        >
          {t.common.delete}
        </button>
      )}
      <button type="submit" className="budget-sheet__save" disabled={props.busy}>
        {props.own === null ? props.create : t.common.save}
      </button>
    </div>
  );
}

/** Delete, asked once: past expenses keep the category, and Deleted can restore it (gap 103). */
function DeleteConfirm(props: {
  state: ProjectionState;
  who: Who;
  category: CategoryRecord;
  onDone: (notice: string, deleted: boolean) => void;
  onFailed: () => void;
  onKeep: () => void;
}) {
  const e = t.categories.editor;
  const name = props.category.data.name;
  const question =
    liveSubcategories(props.state, props.category.id).length > 0
      ? e.confirmDeleteParent(name)
      : e.confirmDelete(name);

  async function remove() {
    try {
      await archiveCategory(props.who, props.category);
      props.onDone(e.deletedNotice(name), true);
    } catch {
      props.onFailed();
    }
  }

  return (
    <div className="cat-editor__confirm" role="group" aria-label={question}>
      <p>{question}</p>
      <div className="cat-editor__actions">
        <button type="button" className="budget-sheet__remove" onClick={props.onKeep}>
          {t.common.keepIt}
        </button>
        <button type="button" className="cat-editor__delete" onClick={() => void remove()}>
          {e.confirmYes}
        </button>
      </div>
    </div>
  );
}
