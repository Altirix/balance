import { useState, type FormEvent } from 'react';
import { hasSubcategories, type CategoryRecord, type ProjectionState } from '@balance/core';
import {
  CategoryId,
  MAX_CATEGORY_ICON_LENGTH,
  MAX_CATEGORY_NAME_LENGTH,
  normalizeLabel,
} from '@balance/schema';
import {
  archiveCategory,
  categoryIconProblem,
  categoryIconValue,
  categoryNameProblem,
  createCategory,
  liveSubcategories,
  parentChoices,
  updateCategory,
} from '../../features/categories';
import { categoryDisplay } from '../../features/expenses/view';
import { HintedField } from '../../components/HintedField';
import { t } from '../../i18n';

/*
 * The form of the Categories screen (`Categories`): name, icon and parent of a new or custom
 * category, and its archive. It opens fresh for each category: the screen keys it.
 */

const c = t.categories;

/**
 * What the form edits: a new category (a sub-category when `parentId` is set), or one custom
 * category.
 */
export type Editing =
  { kind: 'new'; parentId: string | null } | { kind: 'edit'; category: CategoryRecord } | null;

type Who = Parameters<typeof createCategory>[0];

function nameErrorOf(problem: ReturnType<typeof categoryNameProblem>): string | null {
  if (problem === null) return null;
  if (problem === 'duplicate') return c.errorDuplicate;
  return problem === 'chars' ? c.errorChars : c.errorName(MAX_CATEGORY_NAME_LENGTH);
}

function iconErrorOf(problem: ReturnType<typeof categoryIconProblem>): string | null {
  if (problem === null) return null;
  return problem === 'chars' ? c.errorChars : c.errorIcon(MAX_CATEGORY_ICON_LENGTH);
}

function headingOf(editing: NonNullable<Editing>, labelOf: (id: string) => string): string {
  if (editing.kind === 'edit') return c.editHeading(editing.category.data.name);
  return editing.parentId === null ? c.addHeading : c.addSubHeading(labelOf(editing.parentId));
}

/** Stored ID of the parent the form opens with, or '' for a top-level category. */
function parentOf(editing: NonNullable<Editing>): string {
  if (editing.kind === 'edit') return editing.category.data.parent_id ?? '';
  return editing.parentId ?? '';
}

interface CategoryFormProps {
  state: ProjectionState;
  who: Who;
  editing: NonNullable<Editing>;
  /** A change was saved: the form closes with this message. */
  onDone: (message: string) => void;
  onFailed: (failed: boolean) => void;
  onNotice: (message: string | null) => void;
  onCancel: () => void;
}

export function CategoryForm({
  state,
  who,
  editing,
  onDone,
  onFailed,
  onNotice,
  onCancel,
}: CategoryFormProps) {
  const ownId = editing.kind === 'edit' ? editing.category.id : null;
  const [name, setName] = useState(editing.kind === 'edit' ? editing.category.data.name : '');
  const [icon, setIcon] = useState(editing.kind === 'edit' ? editing.category.data.icon : '');
  const [parent, setParent] = useState(() => parentOf(editing));
  const [attempted, setAttempted] = useState(false);

  // A category with sub-categories stays at the top level: one level only (I27).
  const locked = ownId !== null && hasSubcategories(state, ownId);
  const labelOf = (id: string) => categoryDisplay(state, id).label;
  const nameProblem = categoryNameProblem(name, state, ownId);
  const iconProblem = categoryIconProblem(icon);
  const nameError = !attempted && name === '' ? null : nameErrorOf(nameProblem);
  const iconError = iconErrorOf(iconProblem);

  async function save(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    if (nameProblem !== null || iconProblem !== null) {
      document.getElementById(nameProblem !== null ? 'category-name' : 'category-icon')?.focus();
      return;
    }
    const payload = {
      name: normalizeLabel(name),
      icon: categoryIconValue(icon),
      ...(parent === '' ? {} : { parent_id: CategoryId.parse(parent) }),
    };
    onFailed(false);
    try {
      if (editing.kind === 'new') {
        await createCategory(who, payload);
        onDone(c.added(payload.name));
      } else {
        await updateCategory(who, editing.category, payload);
        onDone(c.saved(payload.name));
      }
    } catch {
      onFailed(true);
    }
  }

  return (
    <form className="stack card category-form" onSubmit={(e) => void save(e)} noValidate>
      <h2 className="category-form__title">{headingOf(editing, labelOf)}</h2>
      <HintedField id="category-name" label={c.name} hint={c.nameHint} error={nameError}>
        {(aria) => (
          <input
            id="category-name"
            className="input"
            value={name}
            autoComplete="off"
            maxLength={MAX_CATEGORY_NAME_LENGTH}
            onChange={(e) => setName(e.target.value)}
            {...aria}
          />
        )}
      </HintedField>
      <HintedField id="category-icon" label={c.icon} hint={c.iconHint} error={iconError}>
        {(aria) => (
          <input
            id="category-icon"
            className="input category-form__icon"
            value={icon}
            autoComplete="off"
            maxLength={MAX_CATEGORY_ICON_LENGTH}
            onChange={(e) => setIcon(e.target.value)}
            {...aria}
          />
        )}
      </HintedField>
      <ParentField
        state={state}
        ownId={ownId}
        value={parent}
        locked={locked}
        onChange={setParent}
      />
      <div className="button-row">
        <button type="submit" className="button">
          {c.save}
        </button>
        <button type="button" className="button button--secondary" onClick={onCancel}>
          {c.cancel}
        </button>
      </div>
      {editing.kind === 'edit' ? (
        <ArchiveActions
          state={state}
          who={who}
          category={editing.category}
          onDone={onDone}
          onFailed={onFailed}
          onNotice={onNotice}
        />
      ) : null}
    </form>
  );
}

function ParentField({
  state,
  ownId,
  value,
  locked,
  onChange,
}: {
  state: ProjectionState;
  ownId: string | null;
  value: string;
  locked: boolean;
  onChange: (parent: string) => void;
}) {
  const choices = parentChoices(state, ownId);
  return (
    <div className="field">
      <label className="field__label" htmlFor="category-parent">
        {c.parent}
      </label>
      <select
        id="category-parent"
        className="input"
        value={value}
        disabled={locked}
        onChange={(e) => onChange(e.target.value)}
        aria-describedby="category-parent-hint"
      >
        <option value="">{c.parentNone}</option>
        {choices.map((o) => (
          <option key={o.id} value={o.id}>
            {`${o.icon} ${o.label}`}
          </option>
        ))}
        {value !== '' && !choices.some((o) => o.id === value) ? (
          <option value={value}>{c.archivedOption(categoryDisplay(state, value).label)}</option>
        ) : null}
      </select>
      <p id="category-parent-hint" className="field__hint">
        {locked ? c.parentLocked : c.parentHint}
      </p>
    </div>
  );
}

/** Archive of a custom category, asked once. */
function ArchiveActions({
  state,
  who,
  category,
  onDone,
  onFailed,
  onNotice,
}: {
  state: ProjectionState;
  who: Who;
  category: CategoryRecord;
  onDone: (message: string) => void;
  onFailed: (failed: boolean) => void;
  onNotice: (message: string | null) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  // The archive question; a parent says that its sub-categories leave the list too.
  const question =
    liveSubcategories(state, category.id).length > 0
      ? c.confirmArchiveParent(category.data.name)
      : c.confirmArchive(category.data.name);

  async function archive() {
    onFailed(false);
    try {
      await archiveCategory(who, category);
      onDone(c.archived(category.data.name));
    } catch {
      onFailed(true);
    }
  }

  return (
    <section className="bill-actions" aria-labelledby="category-actions-title">
      <h2 id="category-actions-title">{c.manage}</h2>
      {confirm ? (
        <div className="stack" role="group" aria-label={question}>
          <p>{question}</p>
          <div className="button-row">
            <button type="button" className="button button--danger" onClick={() => void archive()}>
              {c.confirmYes}
            </button>
            <button
              type="button"
              className="button button--secondary"
              onClick={() => setConfirm(false)}
            >
              {c.confirmNo}
            </button>
          </div>
        </div>
      ) : (
        <div className="button-row">
          <button
            type="button"
            className="button button--danger"
            aria-label={c.archive(category.data.name)}
            onClick={() => {
              onNotice(null);
              setConfirm(true);
            }}
          >
            {c.archiveShort}
          </button>
        </div>
      )}
    </section>
  );
}
