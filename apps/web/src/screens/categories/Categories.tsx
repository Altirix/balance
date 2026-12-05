import { useState, type FormEvent } from 'react';
import type { CategoryRecord } from '@balance/core';
import {
  DEFAULT_CATEGORIES,
  MAX_CATEGORY_ICON_LENGTH,
  MAX_CATEGORY_NAME_LENGTH,
  MAX_CUSTOM_CATEGORIES,
  normalizeLabel,
} from '@balance/schema';
import {
  archiveCategory,
  archivedCategories,
  categoryIconProblem,
  categoryIconValue,
  categoryNameProblem,
  createCategory,
  liveCategories,
  updateCategory,
} from '../../features/categories';
import { useExpenseScreenContext } from '../../features/expenses/state';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import '../../styles/categories.css';
import '../../styles/compact-list.css';

/** What the form edits: a new category, or one custom category. */
type Editing = { kind: 'new' } | { kind: 'edit'; category: CategoryRecord } | null;

/**
 * Categories screen (F15-A2): add, rename, and archive the custom categories of the group. Each
 * change is an event in the outbox, so it works offline like the other edits.
 */
export function Categories() {
  const ctx = useExpenseScreenContext();
  const c = t.categories;
  const [editing, setEditing] = useState<Editing>(null);
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('');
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
  const archived = archivedCategories(ctx.state);
  const full = live.length >= MAX_CUSTOM_CATEGORIES;
  const ownId = editing?.kind === 'edit' ? editing.category.id : null;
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
    const payload = { name: normalizeLabel(name), icon: categoryIconValue(icon) };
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
    } catch {
      setFailed(true);
    }
  }

  const form =
    editing === null ? null : (
      <form className="stack card category-form" onSubmit={(e) => void save(e)} noValidate>
        <h2 className="category-form__title">
          {editing.kind === 'new' ? c.addHeading : c.editHeading(editing.category.data.name)}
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
        <div className="button-row">
          <button type="submit" className="button">
            {c.save}
          </button>
          <button type="button" className="button button--secondary" onClick={() => open(null)}>
            {c.cancel}
          </button>
        </div>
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
        {live.length === 0 ? <p className="field__hint">{c.customEmpty}</p> : null}
        {live.length > 0 ? (
          <ul className="preset-list compact-list" aria-label={c.customList}>
            {live.map((category) => (
              <li key={category.id} className="preset-row">
                <span className="preset-row__main">
                  <span className="preset-row__name">
                    <span aria-hidden="true">{category.data.icon}</span> {category.data.name}
                  </span>
                </span>
                {confirmId === category.id ? (
                  <div
                    className="stack preset-row__actions"
                    role="group"
                    aria-label={c.confirmArchive(category.data.name)}
                  >
                    <p>{c.confirmArchive(category.data.name)}</p>
                    <div className="button-row">
                      <button
                        type="button"
                        className="button button--danger"
                        onClick={() => void archive(category)}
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
                  <div className="preset-row__actions">
                    <button
                      type="button"
                      className="button button--secondary"
                      aria-label={c.edit(category.data.name)}
                      onClick={() => open({ kind: 'edit', category })}
                    >
                      {c.editShort}
                    </button>
                    <button
                      type="button"
                      className="button button--secondary"
                      aria-label={c.archive(category.data.name)}
                      onClick={() => {
                        setNotice(null);
                        setConfirmId(category.id);
                      }}
                    >
                      {c.archiveShort}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : null}
        {form}
        {editing === null ? (
          full ? (
            <p className="notice">{c.limit(MAX_CUSTOM_CATEGORIES)}</p>
          ) : (
            <button type="button" className="button" onClick={() => open({ kind: 'new' })}>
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
                <span aria-hidden="true">{category.data.icon}</span> {category.data.name}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="categories-default" className="stack">
        <h2 id="categories-default">{c.defaultsHeading}</h2>
        <p className="field__hint">{c.defaultsHint}</p>
        <ul className="category-chips">
          {DEFAULT_CATEGORIES.map((category) => (
            <li key={category.id} className="category-chip">
              <span aria-hidden="true">{category.icon}</span> {category.label}
            </li>
          ))}
        </ul>
      </section>
    </section>
  );
}
