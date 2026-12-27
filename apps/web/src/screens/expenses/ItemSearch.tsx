import { findItems } from '@balance/core';
import { ChevronDownIcon } from '../../components/icons';
import { formatAmount } from '../../components/money';
import { SearchBar } from '../../components/SearchBar';
import { type ItemLineDraft, linePrice, namesText } from '../../features/expenses/split';
import { FILTER_FROM } from '../../features/roster';
import { t } from '../../i18n';
import type { ItemSearchState } from '../scan/ScanDesk';

export interface SearchProps {
  lines: readonly ItemLineDraft[];
  currency: string;
  search: ItemSearchState & { onSearch: (next: ItemSearchState) => void };
}

/**
 * The search over a long receipt's items (Scanned receipt, Assign items). The list stays whole:
 * the list and the receipt beside it go to the best match, and Enter or ⌄ to the next one.
 */
export function ItemSearch({ lines, currency, search }: SearchProps) {
  const { typed, at } = search;
  const c = t.sheets.items.search;
  if (lines.length <= FILTER_FROM) return null;
  const items = lines.map((line) => {
    const price = linePrice(line, currency);
    return { name: namesText(line), price: price === null ? '' : formatAmount(price, currency) };
  });
  const found = findItems(items, typed);
  const next = found.length === 0 ? 0 : (at + 1) % found.length;
  const goTo = (words: string, places: readonly number[], to: number) =>
    search.onSearch({ typed: words, at: to, foundId: lines[places[to] ?? -1]?.id ?? null });
  return (
    <SearchBar
      label={c.label}
      placeholder={c.label}
      value={typed}
      onChange={(words) => goTo(words, findItems(items, words), 0)}
      onEnter={() => goTo(typed, found, next)}
      end={
        found.length < 2 ? null : (
          <>
            <span className="text-meta" role="status">
              {c.place(Math.min(at, found.length - 1) + 1, found.length)}
            </span>
            <button
              type="button"
              className="icon-button"
              aria-label={c.next}
              onClick={() => goTo(typed, found, next)}
            >
              <ChevronDownIcon className="icon" />
            </button>
          </>
        )
      }
    >
      {typed.trim() === '' || found.length > 0 ? null : (
        <p role="status" className="field__hint">
          {c.none(typed.trim())}
        </p>
      )}
    </SearchBar>
  );
}
