import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { ProjectionState } from '@balance/core';
import {
  categoryOptions,
  quickCategoryIds,
  type CategoryOption,
} from '../features/categories/view';
import { t } from '../i18n';

/** Search field shows from this many choices on. */
const SEARCH_FROM = 12;
/** Quick picks kept in the row; the style hides the last one on a narrow phone. */
const QUICK_COUNT = 4;

interface CategoryPickerProps {
  /** Label of the field ("Category"). */
  legend: string;
  /** Field name, unique on the page. It names the field's elements for tests and autofill. */
  name: string;
  state: Pick<ProjectionState, 'categories' | 'expenses'>;
  /** Member whose recent categories become the quick picks. */
  memberId: string;
  /** Stored `category_id` that is chosen now. */
  value: string;
  onChange: (categoryId: string) => void;
}

function labelOf(c: CategoryOption): string {
  return c.archived ? t.categories.archivedOption(c.label) : c.label;
}

/**
 * Compact category field (F15-A1, F15-A2). Collapsed it is one row: the label, the chosen
 * category as a button, and a few quick picks (the member's recent categories). The button or
 * "More" opens an inline panel with all categories in a grid: the defaults, then the custom ones.
 * An archived custom category shows only when the form opened with it, marked as archived.
 */
export function CategoryPicker({
  legend,
  name,
  state,
  memberId,
  value,
  onChange,
}: CategoryPickerProps) {
  const p = t.categories.picker;
  // An archived category stays a choice for the record that had it when the form opened.
  const [initial] = useState(value);
  const options = useMemo(() => categoryOptions(state, initial), [state, initial]);
  const quickIds = useMemo(
    () => quickCategoryIds(state, memberId, options, QUICK_COUNT + 1),
    [state, memberId, options],
  );
  const chosen = options.find((o) => o.id === value);
  const quick = quickIds
    .filter((id) => id !== value)
    .slice(0, QUICK_COUNT)
    .map((id) => options.find((o) => o.id === id))
    .filter((o): o is CategoryOption => o !== undefined);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const labelId = useId();
  const panelId = useId();
  const searchable = options.length > SEARCH_FROM;

  const needle = query.trim().toLocaleLowerCase();
  const shown =
    needle === ''
      ? options
      : options.filter((o) => labelOf(o).toLocaleLowerCase().includes(needle));
  const defaults = shown.filter((o) => !o.custom);
  const customs = shown.filter((o) => o.custom);
  // Roving tab stop: the chosen one when it shows, else the first.
  const stopId = shown.some((o) => o.id === value) ? value : shown[0]?.id;

  function close(): void {
    setOpen(false);
    setQuery('');
    triggerRef.current?.focus();
  }

  function pick(id: string): void {
    onChange(id);
    close();
  }

  // On open, bring the chosen option into view and put the focus on it.
  useEffect(() => {
    if (!open) return;
    panelRef.current?.scrollIntoView?.({ block: 'nearest' });
    const target = gridRef.current?.querySelector<HTMLElement>('[tabindex="0"]');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: 'nearest' });
  }, [open]);

  function columnsOf(grid: HTMLElement): number {
    const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length;
    return Math.max(1, cols);
  }

  function onGridKey(event: KeyboardEvent<HTMLDivElement>): void {
    const radios = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]'));
    const at = radios.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    const cols = columnsOf(event.currentTarget.querySelector<HTMLElement>('.cat-grid')!);
    let next: number;
    switch (event.key) {
      case 'ArrowRight':
        next = Math.min(radios.length - 1, at + 1);
        break;
      case 'ArrowLeft':
        next = Math.max(0, at - 1);
        break;
      case 'ArrowDown':
        next = Math.min(radios.length - 1, at + cols);
        break;
      case 'ArrowUp':
        next = Math.max(0, at - cols);
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = radios.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    radios[next]?.focus();
  }

  function onPanelKey(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }

  function renderGrid(items: CategoryOption[]) {
    return (
      <div className="cat-grid">
        {items.map((c) => (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={value === c.id}
            tabIndex={c.id === stopId ? 0 : -1}
            className="cat-option"
            data-value={c.id}
            onClick={() => pick(c.id)}
          >
            <span aria-hidden="true">{c.icon}</span>
            <span className="cat-option__name">{labelOf(c)}</span>
          </button>
        ))}
      </div>
    );
  }

  return (
    <div className="cat-picker" role="group" aria-labelledby={labelId} data-field={name}>
      <div className="cat-row">
        <span id={labelId} className="cat-row__label">
          {legend}
        </span>
        <button
          ref={triggerRef}
          type="button"
          className="cat-trigger"
          aria-label={p.trigger(legend, chosen === undefined ? '' : labelOf(chosen))}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => (open ? close() : setOpen(true))}
        >
          <span aria-hidden="true">{chosen?.icon}</span>
          <span className="cat-trigger__name">{chosen === undefined ? '' : labelOf(chosen)}</span>
        </button>
        <div className="cat-quick" role="group" aria-label={p.quick}>
          {quick.map((c) => (
            <button
              key={c.id}
              type="button"
              className="cat-quick__btn"
              aria-label={c.label}
              title={c.label}
              onClick={() => onChange(c.id)}
            >
              <span aria-hidden="true">{c.icon}</span>
            </button>
          ))}
        </div>
      </div>
      {open ? (
        <div id={panelId} ref={panelRef} className="cat-panel" onKeyDown={onPanelKey}>
          <div className="cat-panel__bar">
            {searchable ? (
              <input
                type="search"
                className="input cat-panel__search"
                aria-label={p.search}
                placeholder={p.search}
                value={query}
                autoComplete="off"
                enterKeyHint="search"
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.preventDefault();
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    gridRef.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
                  }
                }}
              />
            ) : (
              <span className="cat-panel__spacer" />
            )}
            <button type="button" className="cat-panel__close" onClick={close}>
              {p.close}
            </button>
          </div>
          <div
            ref={gridRef}
            className="cat-panel__list"
            role="radiogroup"
            aria-label={p.chooser(legend)}
            onKeyDown={onGridKey}
          >
            {defaults.length > 0 ? renderGrid(defaults) : null}
            {customs.length > 0 ? (
              <>
                <p className="cat-panel__group" aria-hidden="true">
                  {p.groupCustom}
                </p>
                {renderGrid(customs)}
              </>
            ) : null}
            {shown.length === 0 ? <p className="cat-panel__empty">{p.noMatch}</p> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
