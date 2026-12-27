import '../styles/search-bar.css';
import type { ReactNode, Ref } from 'react';
import { SearchIcon } from './icons';

interface SearchBarProps {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  onFocus?: () => void;
  /** Enter in the field; without it, nothing. */
  onEnter?: () => void;
  inputRef?: Ref<HTMLInputElement>;
  id?: string;
  describedBy?: string;
  /** The field shows its accent border while what it controls is open. */
  open?: boolean;
  /** A button at the field's end (the Expenses Filters button). */
  end?: ReactNode;
  /** What sits under the field and stays stuck with it (suggestions, filters). */
  children?: ReactNode;
}

/**
 * The search of a list (Expenses, Activity, a receipt's items): a pill field with the search icon, on a band that
 * stays stuck under the header pill while the list scrolls, with the day heads stuck under it.
 */
export function SearchBar(props: SearchBarProps) {
  return (
    <div className="search-bar" role="search">
      <div className="search-bar__field" data-open={props.open ?? false}>
        <SearchIcon className="icon search-bar__icon" />
        <input
          ref={props.inputRef}
          id={props.id}
          type="search"
          className="search-bar__input"
          aria-label={props.label}
          aria-describedby={props.describedBy}
          placeholder={props.placeholder}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="search"
          value={props.value}
          onFocus={props.onFocus}
          onChange={(e) => props.onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            props.onEnter?.();
          }}
        />
        {props.end}
      </div>
      {props.children}
    </div>
  );
}
