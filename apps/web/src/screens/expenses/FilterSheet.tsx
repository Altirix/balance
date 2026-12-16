import { useId, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../i18n';
import { CloseIcon, SearchIcon, TickIcon } from '../../components/icons';
import { useModal } from '../../components/useModal';
import '../../styles/filter-sheet.css';

/** One row of a filter sheet: a tile or avatar, the name, an optional line under it, a count. */
export interface SheetOption {
  id: string;
  name: string;
  /** The line under the name: a category's sub-categories. */
  sub?: string;
  lead: ReactNode;
  /** Expenses the option adds to the other filters of the search. */
  count: number;
}

/** What the ticks read back: the words, and the operator they write. */
export interface SheetReadback {
  label: string;
  operator: string;
}

interface FilterSheetProps {
  title: string;
  options: readonly SheetOption[];
  /** The ids the search picks now: the sheet opens with them ticked. */
  initial: readonly string[];
  /** The Category sheet has a search over the names. */
  searchLabel?: string;
  readback: (ids: readonly string[]) => SheetReadback | null;
  /** Expenses the search would show with these ticks. */
  total: (ids: readonly string[]) => number;
  onApply: (ids: string[]) => void;
  onClose: () => void;
}

/**
 * A bottom sheet of the filter row (boards ExpensesFilterCategory, ExpensesFilterPaidBy, gap 54):
 * tick boxes with counts, the operator the ticks write and how many expenses that shows, then
 * Clear and Show N expenses. Several ticks write one OR. Escape or × closes without a change.
 */
export function FilterSheet(props: FilterSheetProps) {
  const s = t.search.sheet;
  const uid = useId();
  const titleId = `${uid}-title`;
  const { rootRef, keepRef, onKeyDown } = useModal<HTMLButtonElement>(props.onClose, false);
  const [ticked, setTicked] = useState<readonly string[]>(props.initial);
  const [find, setFind] = useState('');

  // Ticks keep the order of the list, so the operator reads the same however they were made.
  const ids = props.options.filter((o) => ticked.includes(o.id)).map((o) => o.id);
  const needle = find.trim().toLocaleLowerCase();
  const shown =
    needle === ''
      ? props.options
      : props.options.filter((o) =>
          `${o.name} ${o.sub ?? ''}`.toLocaleLowerCase().includes(needle),
        );
  const readback = props.readback(ids);
  const total = props.total(ids);
  const toggle = (id: string) =>
    setTicked((now) => (now.includes(id) ? now.filter((x) => x !== id) : [...now, id]));

  return createPortal(
    <div
      className="filter-sheet-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
    >
      <div
        ref={rootRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="filter-sheet"
        onKeyDown={onKeyDown}
      >
        <span className="filter-sheet__handle" aria-hidden="true" />
        <div className="filter-sheet__head">
          <h2 id={titleId} className="filter-sheet__title">
            {props.title}
          </h2>
          <button
            ref={keepRef}
            type="button"
            className="filter-sheet__close"
            aria-label={s.close}
            onClick={props.onClose}
          >
            <CloseIcon className="icon" />
          </button>
        </div>
        {props.searchLabel === undefined ? null : (
          <label className="filter-sheet__search">
            <SearchIcon className="icon" />
            <input
              type="search"
              aria-label={props.searchLabel}
              placeholder={props.searchLabel}
              autoComplete="off"
              enterKeyHint="search"
              value={find}
              onChange={(e) => setFind(e.target.value)}
            />
          </label>
        )}
        <div className="filter-sheet__list" role="group" aria-labelledby={titleId}>
          {shown.map((o) => (
            <SheetRow
              key={o.id}
              option={o}
              checked={ticked.includes(o.id)}
              onToggle={() => toggle(o.id)}
            />
          ))}
          {shown.length === 0 ? <p className="filter-sheet__empty">{s.noCategory}</p> : null}
        </div>
        {readback === null ? null : (
          <div className="filter-sheet__readback" role="status">
            <span className="filter-sheet__readback-text">
              <span className="filter-sheet__readback-label">{readback.label}</span>
              <code className="filter-sheet__readback-op">{readback.operator}</code>
            </span>
            <span className="filter-sheet__count">{s.count(total)}</span>
          </div>
        )}
        <div className="filter-sheet__actions">
          <button type="button" className="filter-sheet__clear" onClick={() => setTicked([])}>
            {s.clear}
          </button>
          <button type="button" className="filter-sheet__show" onClick={() => props.onApply(ids)}>
            {s.show(total)}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function SheetRow(props: { option: SheetOption; checked: boolean; onToggle: () => void }) {
  const { option } = props;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={props.checked}
      aria-label={t.search.sheet.optionLabel(option.name, option.count)}
      className="filter-sheet__row"
      onClick={props.onToggle}
    >
      {option.lead}
      <span className="filter-sheet__name" aria-hidden="true">
        <span className="filter-sheet__label">{option.name}</span>
        {option.sub === undefined || option.sub === '' ? null : (
          <span className="filter-sheet__sub">{option.sub}</span>
        )}
      </span>
      <span className="filter-sheet__n" aria-hidden="true">
        {option.count}
      </span>
      <span className="filter-sheet__box" aria-hidden="true">
        {props.checked ? <TickIcon className="icon" /> : null}
      </span>
    </button>
  );
}
