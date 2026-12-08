import { useState, type FormEvent } from 'react';
import { hasSubcategories, type CategoryRecord } from '@balance/core';
import {
  CategoryId,
  DEFAULT_CATEGORIES,
  MAX_CATEGORY_ICON_LENGTH,
  MAX_CATEGORY_NAME_LENGTH,
  MAX_CUSTOM_CATEGORIES,
  normalizeLabel,
  seedSubcategories,
  type CategorySeed,
} from '@balance/schema';
import {
  archiveCategory,
  archivedCategories,
  categoryIconProblem,
  categoryIconValue,
  categoryNameProblem,
  createCategory,
  isHiddenCategory,
  liveCategories,
  liveSubcategories,
  parentChoices,
  updateCategory,
} from '../../features/categories';
import { categoryDisplay } from '../../features/expenses/view';
import { useExpenseScreenContext } from '../../features/expenses/state';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import '../../styles/categories.css';
import '../../styles/compact-list.css';

/**
 * What the form edits: a new category (a sub-category when `parentId` is set), or one custom
 * category.
 */
type Editing =
  { kind: 'new'; parentId: string | null } | { kind: 'edit'; category: CategoryRecord } | null;

/** Where the open form shows: under the custom list, under a parent, or under the edited row. */
function anchorOf(editing: Editing): string | null {
  if (editing === null) return null;
  if (editing.kind === 'edit') return `edit:${editing.category.id}`;
  return editing.parentId === null ? 'new' : `sub:${editing.parentId}`;
}

/**
 * Categories screen (F15-A2, D37): add, rename, re-parent, and archive the custom categories of
 * the group, and add sub-categories under any top-level category, default or custom. Sub-categories
 * are listed indented under their parent. Each change is an event in the outbox, so it works
 * offline like the other edits.
 */
export function Categories() {
  const ctx = useExpenseScreenContext();
  const c = t.categories;
  const [editing, setEditing] = useState<Editing>(null);
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('');
  /** Stored ID of the chosen parent, or '' for a top-level category. */
  const [parent, setParent] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  if (ctx === null) {
    return (
      <section aria-labelledby="screen-title">
        <PageHeader title={c.title} backTo="/more" />
        <p role="status" className="field__hint">
          {c.loading}
        </p>
      </section>
    );
  }

  const who = { groupId: ctx.groupId, memberId: ctx.memberId };
  const live = liveCategories(ctx.state);
  const tops = live.filter((category) => category.data.parent_id === undefined);
  // Archived categories, and the live sub-categories that an archived parent hides (D37).
  const archived = [
    ...archivedCategories(ctx.state),
    ...live.filter((category) => isHiddenCategory(ctx.state, category.id)),
  ];
  const full = live.length >= MAX_CUSTOM_CATEGORIES;
  const ownId = editing?.kind === 'edit' ? editing.category.id : null;
  const anchor = anchorOf(editing);
  // A category with sub-categories stays at the top level: one level only (I27).
  const locked = ownId !== null && hasSubcategories(ctx.state, ownId);
  const choices = parentChoices(ctx.state, ownId);
  const labelOf = (id: string) => categoryDisplay(ctx.state, id).label;
  const nameProblem = categoryNameProblem(name, ctx.state, ownId);
  const iconProblem = categoryIconProblem(icon);
  const nameError =
    nameProblem === null || (!attempted && name === '')
      ? null
      : nameProblem === 'duplicate'
        ? c.errorDuplicate
        : nameProblem === 'chars'
          ? c.errorChars
          : c.errorName(MAX_CATEGORY_NAME_LENGTH);
  const iconError =
    iconProblem === null
      ? null
      : iconProblem === 'chars'
        ? c.errorChars
        : c.errorIcon(MAX_CATEGORY_ICON_LENGTH);

  function open(next: Editing) {
    setEditing(next);
    setName(next?.kind === 'edit' ? next.category.data.name : '');
    setIcon(next?.kind === 'edit' ? next.category.data.icon : '');
    setParent(
      next === null
        ? ''
        : next.kind === 'edit'
          ? (next.category.data.parent_id ?? '')
          : (next.parentId ?? ''),
    );
    setAttempted(false);
    setNotice(null);
    setFailed(false);
    setConfirmId(null);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    if (editing === null || nameProblem !== null || iconProblem !== null) {
      document.getElementById(nameProblem !== null ? 'category-name' : 'category-icon')?.focus();
      return;
    }
    const payload = {
      name: normalizeLabel(name),
      icon: categoryIconValue(icon),
      ...(parent === '' ? {} : { parent_id: CategoryId.parse(parent) }),
    };
    setFailed(false);
    try {
      if (editing.kind === 'new') {
        await createCategory(who, payload);
        setNotice(c.added(payload.name));
      } else {
        await updateCategory(who, editing.category, payload);
        setNotice(c.saved(payload.name));
      }
      setEditing(null);
    } catch {
      setFailed(true);
    }
  }

  async function archive(category: CategoryRecord) {
    setFailed(false);
    try {
      await archiveCategory(who, category);
      setNotice(c.archived(category.data.name));
      setConfirmId(null);
      setEditing(null);
    } catch {
      setFailed(true);
    }
  }

  /** The archive question; a parent says that its sub-categories leave the list too. */
  function confirmText(category: CategoryRecord): string {
    return liveSubcategories(ctx!.state, category.id).length > 0
      ? c.confirmArchiveParent(category.data.name)
      : c.confirmArchive(category.data.name);
  }

  /** A row that opens the editor of a custom category, top-level or sub-category. */
  function editRow(category: CategoryRecord, sub: boolean) {
    return (
      <>
        <button
          type="button"
          className={sub ? 'bill-link category-sub' : 'bill-link'}
          aria-label={c.edit(category.data.name)}
          aria-expanded={ownId === category.id}
          onClick={() => open({ kind: 'edit', category })}
        >
          <span className="bill-link__title" title={category.data.name}>
            <span aria-hidden="true">{category.data.icon}</span> {category.data.name}
          </span>
        </button>
        {anchor === `edit:${category.id}` ? form : null}
      </>
    );
  }

  /**
   * The sub-categories of one top-level category, indented under it: the default ones as plain
   * chips, the custom ones as rows that open their editor, then "Add a sub-category".
   */
  function subBlock(parentId: string, parentName: string, seeds: readonly CategorySeed[] = []) {
    const customs = liveSubcategories(ctx!.state, parentId);
    return (
      <div className="category-subs">
        {seeds.length > 0 ? (
          <ul className="category-chips" aria-label={c.subList(parentName)}>
            {seeds.map((seed) => (
              <li key={seed.id} className="category-chip">
                <span aria-hidden="true">{seed.icon}</span> {seed.label}
              </li>
            ))}
          </ul>
        ) : null}
        {customs.length > 0 ? (
          <ul className="category-subs__list" aria-label={c.subList(parentName)}>
            {customs.map((category) => (
              <li key={category.id}>{editRow(category, true)}</li>
            ))}
          </ul>
        ) : null}
        {anchor === `sub:${parentId}` ? (
          form
        ) : editing === null && !full ? (
          <button
            type="button"
            className="button button--ghost category-subs__add"
            aria-label={c.addSubTo(parentName)}
            onClick={() => open({ kind: 'new', parentId })}
          >
            {c.addSub}
          </button>
        ) : null}
      </div>
    );
  }

  const form =
    editing === null ? null : (
      <form className="stack card category-form" onSubmit={(e) => void save(e)} noValidate>
        <h2 className="category-form__title">
          {editing.kind === 'edit'
            ? c.editHeading(editing.category.data.name)
            : editing.parentId === null
              ? c.addHeading
              : c.addSubHeading(labelOf(editing.parentId))}
        </h2>
        <div className="field">
          <label className="field__label" htmlFor="category-name">
            {c.name}
          </label>
          <input
            id="category-name"
            className="input"
            value={name}
            autoComplete="off"
            maxLength={MAX_CATEGORY_NAME_LENGTH}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={nameError ? true : undefined}
            aria-describedby={`category-name-hint${nameError ? ' category-name-error' : ''}`}
          />
          <p id="category-name-hint" className="field__hint">
            {c.nameHint}
          </p>
          {nameError ? (
            <p id="category-name-error" className="field__error">
              {nameError}
            </p>
          ) : null}
        </div>
        <div className="field">
          <label className="field__label" htmlFor="category-icon">
            {c.icon}
          </label>
          <input
            id="category-icon"
            className="input category-form__icon"
            value={icon}
            autoComplete="off"
            maxLength={MAX_CATEGORY_ICON_LENGTH}
            onChange={(e) => setIcon(e.target.value)}
            aria-invalid={iconError ? true : undefined}
            aria-describedby={`category-icon-hint${iconError ? ' category-icon-error' : ''}`}
          />
          <p id="category-icon-hint" className="field__hint">
            {c.iconHint}
          </p>
          {iconError ? (
            <p id="category-icon-error" className="field__error">
              {iconError}
            </p>
          ) : null}
        </div>
        <div className="field">
          <label className="field__label" htmlFor="category-parent">
            {c.parent}
          </label>
          <select
            id="category-parent"
            className="input"
            value={parent}
            disabled={locked}
            onChange={(e) => setParent(e.target.value)}
            aria-describedby="category-parent-hint"
          >
            <option value="">{c.parentNone}</option>
            {choices.map((o) => (
              <option key={o.id} value={o.id}>
                {`${o.icon} ${o.label}`}
              </option>
            ))}
            {parent !== '' && !choices.some((o) => o.id === parent) ? (
              <option value={parent}>{c.archivedOption(labelOf(parent))}</option>
            ) : null}
          </select>
          <p id="category-parent-hint" className="field__hint">
            {locked ? c.parentLocked : c.parentHint}
          </p>
        </div>
        <div className="button-row">
          <button type="submit" className="button">
            {c.save}
          </button>
          <button type="button" className="button button--secondary" onClick={() => open(null)}>
            {c.cancel}
          </button>
        </div>
        {editing.kind === 'edit' ? (
          <section className="bill-actions" aria-labelledby="category-actions-title">
            <h2 id="category-actions-title">{c.manage}</h2>
            {confirmId === editing.category.id ? (
              <div className="stack" role="group" aria-label={confirmText(editing.category)}>
                <p>{confirmText(editing.category)}</p>
                <div className="button-row">
                  <button
                    type="button"
                    className="button button--danger"
                    onClick={() => void archive(editing.category)}
                  >
                    {c.confirmYes}
                  </button>
                  <button
                    type="button"
                    className="button button--secondary"
                    onClick={() => setConfirmId(null)}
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
                  aria-label={c.archive(editing.category.data.name)}
                  onClick={() => {
                    setNotice(null);
                    setConfirmId(editing.category.id);
                  }}
                >
                  {c.archiveShort}
                </button>
              </div>
            )}
          </section>
        ) : null}
      </form>
    );

  return (
    <section aria-labelledby="screen-title" className="stack categories">
      <PageHeader title={c.title} backTo="/more" />
      <p className="field__hint">{c.intro}</p>

      {notice !== null ? (
        <p role="status" className="notice notice--success">
          {notice}
        </p>
      ) : null}
      {failed ? (
        <p role="alert" className="notice notice--error">
          {c.errorFailed}
        </p>
      ) : null}

      <section aria-labelledby="categories-custom" className="stack">
        <h2 id="categories-custom">{c.customHeading}</h2>
        {tops.length === 0 ? <p className="field__hint">{c.customEmpty}</p> : null}
        {tops.length > 0 ? (
          <ul className="bill-list" aria-label={c.customList}>
            {tops.map((category) => (
              <li key={category.id}>
                {editRow(category, false)}
                {subBlock(category.id, category.data.name)}
              </li>
            ))}
          </ul>
        ) : null}
        {anchor === 'new' ? form : null}
        {editing === null ? (
          full ? (
            <p className="notice">{c.limit(MAX_CUSTOM_CATEGORIES)}</p>
          ) : (
            <button
              type="button"
              className="button"
              onClick={() => open({ kind: 'new', parentId: null })}
            >
              {c.add}
            </button>
          )
        ) : null}
      </section>

      {archived.length > 0 ? (
        <section aria-labelledby="categories-archived" className="stack">
          <h2 id="categories-archived">{c.archivedHeading}</h2>
          <p className="field__hint">{c.archivedHint}</p>
          <ul className="category-chips" aria-label={c.archivedList}>
            {archived.map((category) => (
              <li key={category.id} className="category-chip">
                <span aria-hidden="true">{category.data.icon}</span> {labelOf(category.id)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="categories-default" className="stack">
        <h2 id="categories-default">{c.defaultsHeading}</h2>
        <p className="field__hint">{c.defaultsHint}</p>
        <ul className="bill-list" aria-label={c.defaultsList}>
          {DEFAULT_CATEGORIES.map((category) => (
            <li key={category.id}>
              <p className="category-default">
                <span aria-hidden="true">{category.icon}</span> {category.label}
              </p>
              {subBlock(category.entityId, category.label, seedSubcategories(category.id))}
            </li>
          ))}
        </ul>
      </section>
    </section>
  );
}
