import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { currencySymbol } from '../features/currency/format';
import { currencyLabel, searchCurrencies, type CurrencyChoice } from '../features/currency/list';
import { t } from '../i18n';
import '../styles/currency.css';

interface CurrencyPickerProps {
  /** Id of the button that opens the list, so a screen can move focus to it. */
  id: string;
  /** Selected currency code. It may be a code that is not in the list. */
  value: string;
  onChange: (code: string) => void;
  /** Visible caption above the button. */
  label?: string;
  disabled?: boolean;
  /** A small pill showing the code only, under a big amount (board AddExpense). */
  pill?: boolean;
}

/**
 * Currency picker (F04): a button that shows the symbol and code, and opens a list with a
 * search field. Common currencies come first, then all others. Search matches code, name, and
 * symbol. The search field is a combobox with a listbox: arrow keys move, Enter picks, Escape
 * closes and returns focus to the button.
 */
export function CurrencyPicker({
  id,
  value,
  onChange,
  label,
  disabled,
  pill = false,
}: CurrencyPickerProps) {
  const p = t.currency.picker;
  const uid = useId();
  const listId = `${uid}-list`;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const found = useMemo(() => searchCurrencies(query), [query]);
  const flat: readonly CurrencyChoice[] = useMemo(
    () => [...found.common, ...found.others],
    [found],
  );
  const optionId = (code: string) => `${uid}-opt-${code}`;
  const activeChoice = flat[Math.min(active, flat.length - 1)];

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  const activeCode = activeChoice?.code;
  useEffect(() => {
    if (!open || activeCode === undefined) return;
    document.getElementById(`${uid}-opt-${activeCode}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [open, activeCode, uid]);

  function close(returnFocus: boolean) {
    setOpen(false);
    setQuery('');
    setActive(0);
    if (returnFocus) triggerRef.current?.focus();
  }

  function pick(code: string) {
    onChange(code);
    close(true);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((i) => Math.min(i + 1, flat.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (event.key === 'Home' && event.ctrlKey) {
      event.preventDefault();
      setActive(0);
    } else if (event.key === 'End' && event.ctrlKey) {
      event.preventDefault();
      setActive(Math.max(flat.length - 1, 0));
    } else if (event.key === 'Enter') {
      // Never submit the expense form from the search field.
      event.preventDefault();
      if (activeChoice !== undefined) pick(activeChoice.code);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    }
  }

  const symbol = currencySymbol(value);
  const current = currencyLabel(value);

  const renderOption = (choice: CurrencyChoice) => (
    <div
      key={choice.code}
      id={optionId(choice.code)}
      role="option"
      aria-selected={choice.code === value}
      aria-label={p.optionLabel(choice.symbol, choice.code, choice.name)}
      className={`currency-option${choice === activeChoice ? ' currency-option--active' : ''}`}
      // The search field keeps focus while an option is pressed.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => pick(choice.code)}
    >
      <span className="currency-option__symbol" aria-hidden="true">
        {choice.symbol === choice.code ? '' : choice.symbol}
      </span>
      <span className="currency-option__code" aria-hidden="true">
        {choice.code}
      </span>
      <span className="currency-option__name" aria-hidden="true">
        {choice.name}
      </span>
    </div>
  );

  return (
    <div
      ref={rootRef}
      className={pill ? 'currency-picker currency-picker--pill' : 'currency-picker'}
      onBlur={(e) => {
        const next = e.relatedTarget;
        if (open && !(next instanceof Node && rootRef.current?.contains(next))) close(false);
      }}
    >
      {label ? (
        <span className="field__label" aria-hidden="true">
          {label}
        </span>
      ) : null}
      <button
        id={id}
        ref={triggerRef}
        type="button"
        className="input currency-picker__button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={p.openLabel(current)}
        disabled={disabled}
        onClick={() => (open ? close(false) : setOpen(true))}
      >
        <span aria-hidden="true">{pill || symbol === value ? value : `${symbol} ${value}`}</span>
        <span aria-hidden="true" className="currency-picker__chevron">
          {'▾'}
        </span>
      </button>
      {open ? (
        <div className="currency-picker__panel">
          <label className="sr-only" htmlFor={`${uid}-search`}>
            {p.searchLabel}
          </label>
          <input
            id={`${uid}-search`}
            ref={inputRef}
            className="input"
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={
              activeChoice === undefined ? undefined : optionId(activeChoice.code)
            }
            aria-describedby={`${uid}-hint`}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder={p.searchPlaceholder}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
          />
          <p id={`${uid}-hint`} className="sr-only">
            {p.searchHint}
          </p>
          <p className="sr-only" role="status">
            {query.trim() === '' ? '' : p.count(flat.length)}
          </p>
          <div id={listId} role="listbox" aria-label={p.listLabel} className="currency-list">
            {flat.length === 0 ? (
              <p className="field__hint currency-list__none">{p.none}</p>
            ) : found.filtered ? (
              <div role="group" aria-label={p.results}>
                {found.others.map(renderOption)}
              </div>
            ) : (
              <>
                <div role="group" aria-label={p.common}>
                  <p className="currency-list__heading" aria-hidden="true">
                    {p.common}
                  </p>
                  {found.common.map(renderOption)}
                </div>
                <div role="group" aria-label={p.all}>
                  <p className="currency-list__heading" aria-hidden="true">
                    {p.all}
                  </p>
                  {found.others.map(renderOption)}
                </div>
              </>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
