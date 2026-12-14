import { useState, type ReactNode } from 'react';
import type { CategoryRecord, ProjectionState } from '@balance/core';
import {
  DEFAULT_CATEGORIES,
  MAX_CUSTOM_CATEGORIES,
  seedSubcategories,
  type CategorySeed,
} from '@balance/schema';
import {
  archivedCategories,
  isHiddenCategory,
  liveCategories,
  liveSubcategories,
} from '../../features/categories';
import { categoryDisplay } from '../../features/expenses/view';
import { useExpenseScreenContext } from '../../features/expenses/state';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import { CategoryForm, type Editing } from './CategoryForm';
import '../../styles/categories.css';
import '../../styles/compact-list.css';
import { CategoryGlyph } from '../../components/CategoryTile';
import { categoryVisual } from '../../features/categories/visual';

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
  const [notice, setNotice] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  // Each open starts the form afresh, even on the row that is already open.
  const [opened, setOpened] = useState(0);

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

  const { state } = ctx;
  const live = liveCategories(state);
  const tops = live.filter((category) => category.data.parent_id === undefined);
  const full = live.length >= MAX_CUSTOM_CATEGORIES;
  const anchor = anchorOf(editing);

  function open(next: Editing) {
    setEditing(next);
    setOpened((n) => n + 1);
    setNotice(null);
    setFailed(false);
  }

  const form =
    editing === null ? null : (
      <CategoryForm
        key={`${anchor}:${opened}`}
        state={state}
        who={{ groupId: ctx.groupId, memberId: ctx.memberId }}
        editing={editing}
        onDone={(message) => {
          setNotice(message);
          setEditing(null);
        }}
        onFailed={setFailed}
        onNotice={setNotice}
        onCancel={() => open(null)}
      />
    );
  const list: ListProps = { state, anchor, form, open, canAdd: editing === null && !full };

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
        {tops.length === 0 ? (
          <p className="field__hint">{c.customEmpty}</p>
        ) : (
          <ul className="bill-list" aria-label={c.customList}>
            {tops.map((category) => (
              <li key={category.id}>
                <EditRow category={category} sub={false} {...list} />
                <SubBlock parentId={category.id} parentName={category.data.name} {...list} />
              </li>
            ))}
          </ul>
        )}
        {anchor === 'new' ? form : null}
        {editing === null ? (
          <AddTop full={full} onAdd={() => open({ kind: 'new', parentId: null })} />
        ) : null}
      </section>

      <ArchivedList state={state} live={live} />

      <section aria-labelledby="categories-default" className="stack">
        <h2 id="categories-default">{c.defaultsHeading}</h2>
        <p className="field__hint">{c.defaultsHint}</p>
        <ul className="bill-list" aria-label={c.defaultsList}>
          {DEFAULT_CATEGORIES.map((category) => (
            <li key={category.id}>
              <p className="category-default">
                <span aria-hidden="true">
                  <CategoryGlyph visual={categoryVisual(state, category.id)} />
                </span>{' '}
                {category.label}
              </p>
              <SubBlock
                parentId={category.entityId}
                parentName={category.label}
                seeds={seedSubcategories(category.id)}
                {...list}
              />
            </li>
          ))}
        </ul>
      </section>
    </section>
  );
}

/** What the rows of the lists need from the screen. */
interface ListProps {
  state: ProjectionState;
  anchor: string | null;
  /** The open form, shown at its anchor. */
  form: ReactNode;
  open: (next: Editing) => void;
  /** True when "Add a sub-category" shows: no form open and room for more. */
  canAdd: boolean;
}

function AddTop({ full, onAdd }: { full: boolean; onAdd: () => void }) {
  const c = t.categories;
  if (full) return <p className="notice">{c.limit(MAX_CUSTOM_CATEGORIES)}</p>;
  return (
    <button type="button" className="button" onClick={onAdd}>
      {c.add}
    </button>
  );
}

/** A row that opens the editor of a custom category, top-level or sub-category. */
function EditRow({
  state,
  category,
  sub,
  anchor,
  form,
  open,
}: ListProps & { category: CategoryRecord; sub: boolean }) {
  const c = t.categories;
  const own = `edit:${category.id}`;
  return (
    <>
      <button
        type="button"
        className={sub ? 'bill-link category-sub' : 'bill-link'}
        aria-label={c.edit(category.data.name)}
        aria-expanded={anchor === own}
        onClick={() => open({ kind: 'edit', category })}
      >
        <span className="bill-link__title" title={category.data.name}>
          <span aria-hidden="true">
            <CategoryGlyph visual={categoryVisual(state, category.id)} />
          </span>{' '}
          {category.data.name}
        </span>
      </button>
      {anchor === own ? form : null}
    </>
  );
}

/**
 * The sub-categories of one top-level category, indented under it: the default ones as plain
 * chips, the custom ones as rows that open their editor, then "Add a sub-category".
 */
function SubBlock(
  props: ListProps & { parentId: string; parentName: string; seeds?: readonly CategorySeed[] },
) {
  const { state, anchor, form, open, canAdd, parentId, parentName, seeds = [] } = props;
  const c = t.categories;
  const customs = liveSubcategories(state, parentId);
  return (
    <div className="category-subs">
      {seeds.length > 0 ? (
        <ul className="category-chips" aria-label={c.subList(parentName)}>
          {seeds.map((seed) => (
            <li key={seed.id} className="category-chip">
              <span aria-hidden="true">
                <CategoryGlyph visual={categoryVisual(state, seed.id)} />
              </span>{' '}
              {seed.label}
            </li>
          ))}
        </ul>
      ) : null}
      {customs.length > 0 ? (
        <ul className="category-subs__list" aria-label={c.subList(parentName)}>
          {customs.map((category) => (
            <li key={category.id}>
              <EditRow category={category} sub {...props} />
            </li>
          ))}
        </ul>
      ) : null}
      {anchor === `sub:${parentId}` ? (
        form
      ) : canAdd ? (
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

/** Archived categories, and the live sub-categories that an archived parent hides (D37). */
function ArchivedList({
  state,
  live,
}: {
  state: ProjectionState;
  live: readonly CategoryRecord[];
}) {
  const c = t.categories;
  const archived = [
    ...archivedCategories(state),
    ...live.filter((category) => isHiddenCategory(state, category.id)),
  ];
  if (archived.length === 0) return null;
  return (
    <section aria-labelledby="categories-archived" className="stack">
      <h2 id="categories-archived">{c.archivedHeading}</h2>
      <p className="field__hint">{c.archivedHint}</p>
      <ul className="category-chips" aria-label={c.archivedList}>
        {archived.map((category) => (
          <li key={category.id} className="category-chip">
            <span aria-hidden="true">
              <CategoryGlyph visual={categoryVisual(state, category.id)} />
            </span>{' '}
            {categoryDisplay(state, category.id).label}
          </li>
        ))}
      </ul>
    </section>
  );
}
