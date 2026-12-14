import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import type { ProjectionState } from '@balance/core';
import type { CategoryOption } from '../features/categories/view';
import { categoryVisual } from '../features/categories/visual';
import { t } from '../i18n';
import { CloseIcon, PlusIcon, SearchIcon } from './icons';
import { useModal } from './useModal';
import { CategoryGlyph, CategoryTile } from './CategoryTile';
import { labelOf, pathLabel, type CategoryGroup } from './category-groups';
import '../styles/category-sheet.css';

export interface CategorySheetProps {
  legend: string;
  groups: readonly CategoryGroup[];
  value: string;
  state: Pick<ProjectionState, 'categories'>;
  returnRef: RefObject<HTMLButtonElement | null>;
  /** Chips above the list while there is no search (board CategoryPicker "Suggested"). */
  suggested?: readonly string[];
  /** Offers "Create …" (or "New category") under the list; gets the search text. */
  onCreate?: (name: string) => void;
  onClose: () => void;
  onPick: (categoryId: string) => void;
}

/**
 * The sheet of the category field (board CategoryPicker): a modal dialog with a search field, the
 * suggested chips, and one list box where each top-level category is a card with its
 * sub-categories under it. Focus starts on the list, on the chosen category. Arrow keys, Home and
 * End move, Enter or Space picks, Escape closes. A search that matches a parent shows all its
 * sub-categories; one that matches a sub-category shows its parent too. With `onCreate`, a card
 * under the list makes a new category, named from the search.
 */
export function CategorySheet({
  legend,
  groups,
  value,
  state,
  returnRef,
  suggested = [],
  onCreate,
  onClose,
  onPick,
}: CategorySheetProps) {
  const p = t.categories.picker;
  const uid = useId();
  const titleId = `${uid}-title`;
  const { rootRef, keepRef, onKeyDown } = useModal<HTMLDivElement>(onClose, false, returnRef);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(value);

  const typed = query.trim();
  const needle = typed.toLocaleLowerCase();
  const { shown, flat, firstHit } = searchGroups(groups, needle);
  // The active option: the one moved to, else the first that matches the search itself.
  const activeId = flat.some((o) => o.id === active) ? active : firstHit;
  const optionId = (id: string) => `${uid}-opt-${id}`;
  const chips = needle === '' ? suggested.filter((id) => pathLabel(groups, id) !== '') : [];

  useFollowActive(activeId === undefined ? null : optionId(activeId), suggested.includes(value));

  function onListKey(event: KeyboardEvent<HTMLDivElement>): void {
    const next = movedTo(event.key, flat, activeId);
    if (next !== null) {
      event.preventDefault();
      setActive(next);
    } else if ((event.key === 'Enter' || event.key === ' ') && activeId !== undefined) {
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
      else if (onCreate !== undefined && typed !== '') onCreate(typed);
    }
  }

  const renderOption = (o: CategoryOption, sub: boolean) => (
    <SheetOption
      key={o.id}
      option={o}
      sub={sub}
      id={optionId(o.id)}
      selected={o.id === value}
      active={o.id === activeId}
      state={state}
      onPick={onPick}
    />
  );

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
        <SheetHead titleId={titleId} legend={legend} onClose={onClose} />
        <SearchPill
          query={query}
          placeholder={onCreate === undefined ? p.search : p.searchOrCreate}
          onQuery={(text) => {
            setQuery(text);
            setActive('');
          }}
          onKeyDown={onSearchKey}
        />
        <div className="cat-sheet__body">
          {chips.length > 0 ? (
            <SuggestedChips {...{ chips, groups, value, state, onPick }} />
          ) : null}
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
              <div key={g.top.id} role="none" className="cat-card">
                {renderOption(g.top, false)}
                {g.subs.length > 0 ? (
                  <div role="group" aria-label={labelOf(g.top)}>
                    {g.subs.map((s) => renderOption(s, true))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
          {flat.length === 0 ? (
            <p className="cat-sheet__empty">
              {onCreate === undefined ? p.noMatch : p.noneCalled(typed)}
            </p>
          ) : null}
          {onCreate === undefined ? null : <CreateCard typed={typed} onCreate={onCreate} />}
        </div>
      </div>
    </div>
  );
}

/** Groups and options that match the search; `firstHit` is the first option that matches itself. */
function searchGroups(groups: readonly CategoryGroup[], needle: string) {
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
  const firstHit = (flat.find((o) => needle === '' || hits(o)) ?? flat[0])?.id;
  return { shown, flat, firstHit };
}

/** The option that Arrow keys, Home or End move to; null for any other key. */
function movedTo(
  key: string,
  flat: readonly CategoryOption[],
  activeId: string | undefined,
): string | null {
  const at = flat.findIndex((o) => o.id === activeId);
  const last = flat.length - 1;
  const next =
    key === 'ArrowDown'
      ? Math.min(last, at + 1)
      : key === 'ArrowUp'
        ? Math.max(0, at - 1)
        : key === 'Home'
          ? 0
          : key === 'End'
            ? last
            : null;
  if (next === null) return null;
  return flat[next]?.id ?? null;
}

function SheetOption(props: {
  option: CategoryOption;
  sub: boolean;
  id: string;
  selected: boolean;
  active: boolean;
  state: Pick<ProjectionState, 'categories'>;
  onPick: (categoryId: string) => void;
}) {
  const { option: o, sub, selected } = props;
  const visual = categoryVisual(props.state, o.id);
  const classes = ['cat-item'];
  if (sub) classes.push('cat-item--sub');
  if (props.active) classes.push('cat-item--active');
  return (
    <div
      id={props.id}
      role="option"
      aria-selected={selected}
      className={classes.join(' ')}
      onClick={() => props.onPick(o.id)}
    >
      {sub ? (
        <span className="cat-ink" data-tone={visual.tone} aria-hidden="true">
          <CategoryGlyph visual={visual} />
        </span>
      ) : (
        <CategoryTile visual={visual} size="sheet" />
      )}
      <span className="cat-item__name">{labelOf(o)}</span>
      {!sub && o.custom ? (
        <span className="cat-item__tag" aria-hidden="true">
          {t.categories.picker.custom}
        </span>
      ) : null}
      <span className="cat-item__tick" aria-hidden="true">
        {selected ? '✓' : ''}
      </span>
    </div>
  );
}

/** "Suggested" (board CategoryPicker): the chips of the form's row, the chosen one filled. */
function SuggestedChips(props: {
  chips: readonly string[];
  groups: readonly CategoryGroup[];
  value: string;
  state: Pick<ProjectionState, 'categories'>;
  onPick: (categoryId: string) => void;
}) {
  const headingId = useId();
  return (
    <>
      <p id={headingId} className="cat-sheet__eyebrow">
        {t.categories.picker.suggestedHeading}
      </p>
      <div className="cat-chips__row" role="group" aria-labelledby={headingId}>
        {props.chips.map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={id === props.value}
            className="cat-chip"
            onClick={() => props.onPick(id)}
          >
            <CategoryGlyph visual={categoryVisual(props.state, id)} />
            <span>{pathLabel(props.groups, id)}</span>
          </button>
        ))}
      </div>
    </>
  );
}

/** "Create “Boats”" under the list, or "New category" with no search, and where to edit them. */
function CreateCard({ typed, onCreate }: { typed: string; onCreate: (name: string) => void }) {
  const p = t.categories.picker;
  return (
    <>
      <div className="cat-card cat-card--create">
        <button type="button" className="cat-create" onClick={() => onCreate(typed)}>
          <PlusIcon className="icon" />
          {typed === '' ? p.newCategory : p.create(typed)}
        </button>
      </div>
      <p className="cat-sheet__foot">{p.manage}</p>
    </>
  );
}

/**
 * Keeps the active option in view. The sheet opens at the top when a Suggested chip shows the
 * chosen category (`startAtTop`); else it scrolls to the chosen one.
 */
function useFollowActive(activeElementId: string | null, startAtTop: boolean): void {
  const [atTop] = useState(startAtTop);
  const opened = useRef(true);
  useEffect(() => {
    const first = opened.current;
    opened.current = false;
    if (activeElementId === null || (first && atTop)) return;
    document.getElementById(activeElementId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeElementId, atTop]);
}

function SheetHead(props: { titleId: string; legend: string; onClose: () => void }) {
  return (
    <>
      <span className="cat-sheet__grab" aria-hidden="true" />
      <div className="cat-sheet__head">
        <h2 id={props.titleId} className="cat-sheet__title">
          {props.legend}
        </h2>
        <button
          type="button"
          className="icon-button"
          aria-label={t.categories.picker.close}
          onClick={props.onClose}
        >
          <CloseIcon className="icon" />
        </button>
      </div>
    </>
  );
}

/** The search (board CategoryPicker): a 44px pill with the magnifier. */
function SearchPill(props: {
  query: string;
  placeholder: string;
  onQuery: (text: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}) {
  return (
    <label className="cat-search">
      <SearchIcon className="icon" />
      <input
        type="search"
        aria-label={t.categories.picker.search}
        placeholder={props.placeholder}
        value={props.query}
        autoComplete="off"
        enterKeyHint="search"
        onChange={(e) => props.onQuery(e.target.value)}
        onKeyDown={props.onKeyDown}
      />
    </label>
  );
}
