import { useRef, useState, type FormEvent, type RefObject } from 'react';
import { hasSubcategories, type CategoryRecord, type ProjectionState } from '@balance/core';
import { CategoryId, MAX_CATEGORY_NAME_LENGTH, newId, normalizeLabel } from '@balance/schema';
import { CategorySheet } from '../../components/CategorySheet';
import { CategoryTile } from '../../components/CategoryTile';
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
import {
  budgetRowMeta,
  parentChips,
  spentThisMonth,
  type MonthBudgets,
} from '../../features/categories/pages';
import { draftVisual } from '../../features/categories/visual';
import { categoryDisplay } from '../../features/expenses/view';
import { formatAmount } from '../../features/currency/format';
import type { Who } from '../../group/queue';
import { t } from '../../i18n';
import { BudgetSheet, storedBudget, type BudgetTarget } from './BudgetSheet';
import { ButtonRow, Eyebrow, RowCard } from './CategoryRows';
import { IconGrid } from './IconGrid';

/** What the editor edits: a new category (inside `parentId` when set), or one of the group's. */
export type Editing =
  | {
      kind: 'new';
      parentId: string | null;
      /** Filled in from the picker's search. */ name?: string;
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

function nameErrorOf(problem: ReturnType<typeof categoryNameProblem>): string | null {
  const c = t.categories;
  if (problem === null) return null;
  if (problem === 'duplicate') return c.errorDuplicate;
  return problem === 'chars' ? c.errorChars : c.errorName(MAX_CATEGORY_NAME_LENGTH);
}

/** The head line: "Entertainment › Surf · yours", "top level · colour picked for you". */
function headLine(editing: Editing, parentName: string | null, name: string): string {
  const e = t.categories.editor;
  if (editing.kind === 'new') return parentName === null ? e.headNewTop : e.headNewIn(parentName);
  if (parentName === null) return e.headTop;
  return e.headIn(t.categories.path(parentName, name));
}

/**
 * The category editor (boards CategoryEdit, CategoryNew; gaps 99–102): the tile and where it sits,
 * Name, Inside as chips (Top level, the current parent, the most-used parents, More…), the 32
 * icons, the monthly budget, then Delete and Save, or Create category for a new one.
 */
export function CategoryEditor({ state, who, budgets, editing, onDone }: CategoryEditorProps) {
  const c = t.categories;
  const e = c.editor;
  const own = editing.kind === 'edit' ? editing.category : null;
  // A new category gets its ID now, so its tile shows the tone it will have.
  const [id] = useState(() => own?.id ?? newId());
  const [name, setName] = useState(
    own?.data.name ?? (editing.kind === 'new' ? (editing.name ?? '') : ''),
  );
  const [icon, setIcon] = useState(own?.data.icon ?? '');
  const [parent, setParent] = useState(
    own?.data.parent_id ?? (editing.kind === 'new' ? (editing.parentId ?? '') : ''),
  );
  const [attempted, setAttempted] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<'budget' | 'parents' | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  const [confirm, setConfirm] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);

  // A category with sub-categories stays at the top level: one level only (I27).
  const locked = own !== null && hasSubcategories(state, own.id);
  const nameProblem = categoryNameProblem(name, state, own?.id ?? null);
  const nameError = !attempted && name === '' ? null : nameErrorOf(nameProblem);
  const parentName = parent === '' ? null : categoryDisplay(state, parent).label;
  const visual = draftVisual(state, id, parent, icon);
  const { target, meta: budgetMeta } = budgetOf(state, who, budgets, own, pending, setPending);

  async function save(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    if (nameProblem !== null) {
      document.getElementById('category-name')?.focus();
      return;
    }
    setBusy(true);
    setFailed(false);
    try {
      onDone(await persist(who, own, id, { name, icon, parent }, pending), false, id);
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <form className="cat-editor" onSubmit={(ev) => void save(ev)} noValidate>
      <div className="cat-page__head cat-editor__head">
        <CategoryTile visual={visual} size="head" />
        <span className="cat-page__text">
          <span className="cat-page__title">
            {name.trim() || (own === null ? t.common.newCategory : '')}
          </span>
          <span className="cat-page__meta">{headLine(editing, parentName, name.trim())}</span>
        </span>
      </div>

      <NameField value={name} error={nameError} onChange={setName} />

      <InsideChips
        state={state}
        ownId={own?.id ?? null}
        value={parent}
        locked={locked}
        moreRef={moreRef}
        onChange={setParent}
        onMore={() => setSheet('parents')}
      />

      <p id="category-icon-label" className="cat-editor__label">
        {c.icon}
      </p>
      <IconGrid value={icon} onChange={setIcon} tone={visual.tone} />

      <Eyebrow id="category-editor-budget">{c.pages.budgetHeading}</Eyebrow>
      <RowCard labelledBy="category-editor-budget">
        <ButtonRow
          name={c.pages.monthlyBudget}
          meta={budgetMeta}
          onClick={() => setSheet('budget')}
        />
      </RowCard>

      {failed ? (
        <p role="alert" className="notice notice--error cat-editor__failed">
          {t.common.changeNotSaved}
        </p>
      ) : null}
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
        <EditorActions own={own} busy={busy} onDelete={() => setConfirm(true)} />
      )}

      {sheet === 'budget' ? (
        <BudgetSheet
          group={false}
          name={name.trim() || t.common.newCategory}
          currency={budgets.currency}
          target={target}
          spent={own === null ? 0 : spentThisMonth(state, budgets, own.id)}
          onDone={() => setSheet(null)}
          onClose={() => setSheet(null)}
        />
      ) : null}
      {sheet === 'parents' ? (
        <CategorySheet
          legend={e.inside}
          groups={parentChoices(state, own?.id ?? null).map((top) => ({ top, subs: [] }))}
          value={parent}
          state={state}
          returnRef={moreRef}
          onClose={() => setSheet(null)}
          onPick={(picked) => {
            setParent(picked);
            setSheet(null);
          }}
        />
      ) : null}
    </form>
  );
}

/** The draft of the editor's fields. */
interface Draft {
  name: string;
  icon: string;
  parent: string;
}

/** Creates or updates the category, with the budget a new one was given. Returns the notice. */
async function persist(
  who: Who,
  own: CategoryRecord | null,
  id: string,
  draft: Draft,
  pending: number | null,
): Promise<string> {
  const c = t.categories;
  const payload = {
    name: normalizeLabel(draft.name),
    icon: categoryIconValue(draft.icon),
    ...(draft.parent === '' ? {} : { parent_id: CategoryId.parse(draft.parent) }),
  };
  if (own !== null) {
    await updateCategory(who, own, payload);
    return c.saved(payload.name);
  }
  await createCategory(who, payload, id);
  if (pending !== null) await setBudget(who, id, pending);
  return c.added(payload.name);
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

function NameField(props: {
  value: string;
  error: string | null;
  onChange: (value: string) => void;
}) {
  const c = t.categories;
  return (
    <>
      <label className="cat-editor__label" htmlFor="category-name">
        {t.common.name}
      </label>
      <input
        id="category-name"
        className="cat-editor__input"
        value={props.value}
        placeholder={c.editor.namePlaceholder}
        autoComplete="off"
        maxLength={MAX_CATEGORY_NAME_LENGTH}
        aria-invalid={props.error === null ? undefined : true}
        aria-describedby={props.error === null ? undefined : 'category-name-error'}
        onChange={(ev) => props.onChange(ev.target.value)}
      />
      {props.error === null ? null : (
        <p id="category-name-error" className="cat-editor__error">
          {props.error}
        </p>
      )}
    </>
  );
}

/** Delete and Save for one of yours, Create category for a new one. */
function EditorActions(props: { own: CategoryRecord | null; busy: boolean; onDelete: () => void }) {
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
        {props.own === null ? e.create : t.common.save}
      </button>
    </div>
  );
}

/** Inside: Top level, then up to three parents as chips, then More… (gap 101). */
function InsideChips(props: {
  state: ProjectionState;
  ownId: string | null;
  value: string;
  locked: boolean;
  moreRef: RefObject<HTMLButtonElement | null>;
  onChange: (parent: string) => void;
  onMore: () => void;
}) {
  const c = t.categories;
  const e = c.editor;
  // The chips are chosen once, so a tap does not reorder them under the finger.
  const [chips] = useState(() => parentChips(props.state, props.value, props.ownId));
  const shown =
    props.value === '' || chips.includes(props.value)
      ? chips
      : [props.value, ...chips.slice(0, -1)];
  const chip = (value: string, label: string) => (
    <button
      key={value || 'top'}
      type="button"
      role="radio"
      aria-checked={props.value === value}
      className="cat-editor__chip"
      disabled={props.locked}
      onClick={() => props.onChange(value)}
    >
      {label}
    </button>
  );
  return (
    <>
      <p id="category-parent-label" className="cat-editor__label">
        {e.inside}
      </p>
      <div
        className="cat-editor__chips"
        role="radiogroup"
        aria-labelledby="category-parent-label"
        aria-describedby={props.locked ? 'category-parent-locked' : undefined}
      >
        {chip('', e.topLevel)}
        {shown.map((id) => chip(id, categoryDisplay(props.state, id).label))}
        <button
          ref={props.moreRef}
          type="button"
          className="cat-editor__chip"
          aria-label={e.moreLabel}
          disabled={props.locked}
          onClick={props.onMore}
        >
          {t.common.more}
        </button>
      </div>
      {props.locked ? (
        <p id="category-parent-locked" className="cat-page__hint cat-editor__hint">
          {c.parentLocked}
        </p>
      ) : null}
    </>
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
