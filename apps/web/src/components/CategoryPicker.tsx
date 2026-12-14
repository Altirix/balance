import {
  Fragment,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import type { ProjectionState } from '@balance/core';
import {
  categoryOptions,
  subcategoryOptions,
  type CategoryOption,
} from '../features/categories/view';
import { t } from '../i18n';
import { CloseIcon } from './icons';
import { useModal } from './useModal';
import { CategoryGlyph } from './CategoryTile';
import { categoryVisual } from '../features/categories/visual';
import '../styles/category-picker.css';

interface CategoryPickerProps {
  /** Label of the field ("Category"). */
  legend: string;
  /** Field name, unique on the page. It names the field's elements for tests and autofill. */
  name: string;
  state: Pick<ProjectionState, 'categories'>;
  /** Stored `category_id` that is chosen now. */
  value: string;
  /** True when the app chose `value` from the description (D41): a small mark shows by the label. */
  suggested?: boolean;
  /** Called on every pick in the sheet, also of the category chosen now, so a form can tell that
   * the person chose it. Closing the sheet without a pick does not call it. */
  onChange: (categoryId: string) => void;
}

/** A top-level category and the sub-categories shown under it. */
export interface CategoryGroup {
  top: CategoryOption;
  subs: readonly CategoryOption[];
}

function labelOf(c: CategoryOption): string {
  return c.archived ? t.categories.archivedOption(c.label) : c.label;
}

/** Every category a picker offers, each sub-category under its parent. `initial` stays offered
 * when it is archived: the record that had it when the form opened may keep it. */
export function useCategoryGroups(
  state: Pick<ProjectionState, 'categories'>,
  initial: string,
): CategoryGroup[] {
  return useMemo(
    () =>
      categoryOptions(state, initial).map((top) => ({
        top,
        subs: subcategoryOptions(state, top.id, initial),
      })),
    [state, initial],
  );
}

/** "Utilities › Electricity" for a sub-category, the name for a top-level one, '' when not offered. */
export function pathLabel(groups: readonly CategoryGroup[], id: string): string {
  for (const g of groups) {
    if (g.top.id === id) return labelOf(g.top);
    const sub = g.subs.find((s) => s.id === id);
    if (sub !== undefined) return t.categories.path(labelOf(g.top), labelOf(sub));
  }
  return '';
}

/**
 * Category field (F15-A1, F15-A2, D37): one line with the label and the chosen category, "Utilities
 * › Electricity" for a sub-category. It opens a sheet with every category in one list, each
 * sub-category under its parent, and a search at the top. One tap picks and closes the sheet. An
 * expense has one category, a top-level one or a sub-category, never several. An archived custom
 * category shows only when the form opened with it, marked as archived.
 */
export function CategoryPicker({
  legend,
  name,
  state,
  value,
  suggested = false,
  onChange,
}: CategoryPickerProps) {
  const p = t.categories.picker;
  // An archived category stays a choice for the record that had it when the form opened.
  const [initial] = useState(value);
  const groups = useCategoryGroups(state, initial);
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const labelId = useId();
  const markId = `${labelId}-mark`;

  const shown = pathLabel(groups, value);
  const chosen = shown === '' ? undefined : value;

  return (
    <div className="field cat-field" data-field={name}>
      <span id={labelId} className="field__label">
        {legend}
        {suggested ? (
          <span id={markId} className="badge cat-field__mark">
            {p.suggested}
          </span>
        ) : null}
      </span>
      <button
        ref={triggerRef}
        id={name}
        type="button"
        className="input cat-field__button"
        aria-label={p.trigger(legend, shown)}
        aria-describedby={suggested ? markId : undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <span className="cat-field__icon" aria-hidden="true">
          {chosen === undefined ? null : <CategoryGlyph visual={categoryVisual(state, chosen)} />}
        </span>
        <span className="cat-field__name">{shown}</span>
        <span className="cat-field__chevron" aria-hidden="true">
          {'▾'}
        </span>
      </button>
      {open
        ? createPortal(
            <CategorySheet
              legend={legend}
              groups={groups}
              value={value}
              state={state}
              returnRef={triggerRef}
              onClose={() => setOpen(false)}
              onPick={(id) => {
                setOpen(false);
                onChange(id);
              }}
            />,
            document.body,
          )
        : null}
    </div>
  );
}

export interface CategorySheetProps {
  legend: string;
  groups: readonly CategoryGroup[];
  value: string;
  state: Pick<ProjectionState, 'categories'>;
  returnRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onPick: (categoryId: string) => void;
}

/**
 * The sheet of the category field: a modal dialog with a search field and one list box. Focus
 * starts on the list, on the chosen category. Arrow keys, Home and End move, Enter or Space picks,
 * Escape closes. A search that matches a parent shows all its sub-categories; one that matches a
 * sub-category shows its parent too.
 */
export function CategorySheet({
  legend,
  groups,
  value,
  state,
  returnRef,
  onClose,
  onPick,
}: CategorySheetProps) {
  const p = t.categories.picker;
  const uid = useId();
  const titleId = `${uid}-title`;
  const { rootRef, keepRef, onKeyDown } = useModal<HTMLDivElement>(onClose, false, returnRef);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(value);

  const needle = query.trim().toLocaleLowerCase();
  const hits = (o: CategoryOption) => labelOf(o).toLocaleLowerCase().includes(needle);
  const shown: CategoryGroup[] = [];
  for (const g of groups) {
    if (needle === '' || hits(g.top)) shown.push(g);
    else {
      const subs = g.subs.filter(hits);
      if (subs.length > 0) shown.push({ top: g.top, subs });
    }
  }
  const flat = shown.flatMap((g) => [g.top, ...g.subs]);
  // The active option: the one moved to, else the first that matches the search itself.
  const activeId = flat.some((o) => o.id === active)
    ? active
    : (flat.find((o) => needle === '' || hits(o)) ?? flat[0])?.id;
  const optionId = (id: string) => `${uid}-opt-${id}`;

  useEffect(() => {
    if (activeId === undefined) return;
    document.getElementById(`${uid}-opt-${activeId}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId, uid]);

  function move(event: KeyboardEvent<HTMLElement>): boolean {
    const at = flat.findIndex((o) => o.id === activeId);
    let next: number;
    switch (event.key) {
      case 'ArrowDown':
        next = Math.min(flat.length - 1, at + 1);
        break;
      case 'ArrowUp':
        next = Math.max(0, at - 1);
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = flat.length - 1;
        break;
      default:
        return false;
    }
    event.preventDefault();
    const target = flat[next];
    if (target !== undefined) setActive(target.id);
    return true;
  }

  function onListKey(event: KeyboardEvent<HTMLDivElement>): void {
    if (move(event)) return;
    if ((event.key === 'Enter' || event.key === ' ') && activeId !== undefined) {
      event.preventDefault();
      onPick(activeId);
    }
  }

  function onSearchKey(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      keepRef.current?.focus();
    } else if (event.key === 'Enter') {
      // Never submit the form behind the sheet.
      event.preventDefault();
      if (activeId !== undefined) onPick(activeId);
    }
  }

  function renderOption(o: CategoryOption, sub: boolean) {
    const selected = o.id === value;
    const classes = ['cat-item'];
    if (sub) classes.push('cat-item--sub');
    if (o.id === activeId) classes.push('cat-item--active');
    return (
      <div
        key={o.id}
        id={optionId(o.id)}
        role="option"
        aria-selected={selected}
        className={classes.join(' ')}
        onClick={() => onPick(o.id)}
      >
        <span className="cat-item__icon" aria-hidden="true">
          <CategoryGlyph visual={categoryVisual(state, o.id)} />
        </span>
        <span className="cat-item__name">{labelOf(o)}</span>
        <span className="cat-item__tick" aria-hidden="true">
          {selected ? '✓' : ''}
        </span>
      </div>
    );
  }

  return (
    <div
      className="cat-sheet-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={rootRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="cat-sheet"
        onKeyDown={onKeyDown}
      >
        <div className="cat-sheet__head">
          <h2 id={titleId} className="cat-sheet__title">
            {legend}
          </h2>
          <button type="button" className="icon-button" aria-label={p.close} onClick={onClose}>
            <CloseIcon className="icon" />
          </button>
        </div>
        <input
          type="search"
          className="input"
          aria-label={p.search}
          placeholder={p.search}
          value={query}
          autoComplete="off"
          enterKeyHint="search"
          onChange={(e) => {
            setQuery(e.target.value);
            setActive('');
          }}
          onKeyDown={onSearchKey}
        />
        <div
          ref={keepRef}
          role="listbox"
          tabIndex={0}
          aria-label={p.chooser(legend)}
          aria-activedescendant={activeId === undefined ? undefined : optionId(activeId)}
          className="cat-list"
          onKeyDown={onListKey}
        >
          {shown.map((g) => (
            <Fragment key={g.top.id}>
              {renderOption(g.top, false)}
              {g.subs.length > 0 ? (
                <div role="group" aria-label={labelOf(g.top)}>
                  {g.subs.map((s) => renderOption(s, true))}
                </div>
              ) : null}
            </Fragment>
          ))}
        </div>
        {flat.length === 0 ? <p className="cat-sheet__empty">{p.noMatch}</p> : null}
      </div>
    </div>
  );
}
