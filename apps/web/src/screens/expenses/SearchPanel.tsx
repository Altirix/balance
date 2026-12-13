import { useId, useMemo, useRef, useState } from 'react';
import { t } from '../../i18n';
import {
  AlertCircleIcon,
  ChevronLeftIcon,
  ChipCloseIcon,
  CloseIcon,
  InfoIcon,
  SearchIcon,
  SlidersIcon,
  SparkIcon,
} from '../../components/icons';
import {
  hintParts,
  hintText,
  parseSearch,
  queryChips,
  removeSpan,
  suggestFilter,
  type QueryChip,
  type QueryContext,
  type QuerySuggestion,
} from '../../features/expenses/query';
import {
  addToken,
  replaceWordBeingTyped,
  valueSuggestions,
} from '../../features/expenses/query/typing';

interface SearchPanelProps {
  ctx: QueryContext;
  /** What is in the field now. */
  value: string;
  /** A key press: the list follows a moment later. */
  onType: (query: string) => void;
  /** A tap that rewrites the query (a token, a chip's ×, Use): the list follows at once. */
  onSet: (query: string) => void;
  /** The query the "Filter instead?" card was closed for. */
  dismissed: string | null;
  onDismiss: (query: string) => void;
}

/**
 * The search of the Expenses tab (board Expenses with its search states, boards SearchB,
 * SearchBApplied): the field with the Filters button, then, while open, the token row, the value
 * suggestions while a member or category is typed, the applied filters as chips, and the
 * "Filter instead?" card.
 */
export function SearchPanel({ ctx, value, onType, onSet, dismissed, onDismiss }: SearchPanelProps) {
  const s = t.search.panel;
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(value.trim() !== '');
  const [adding, setAdding] = useState(false);

  const parsed = useMemo(() => parseSearch(value, ctx), [value, ctx]);
  const chips = useMemo(() => queryChips(parsed, value, ctx), [parsed, value, ctx]);
  const values = useMemo(() => (open ? valueSuggestions(value, ctx) : []), [open, value, ctx]);
  const suggestion = useMemo(
    () => (dismissed === value ? null : suggestFilter(value, ctx)),
    [dismissed, value, ctx],
  );
  const example = ctx.members.find((m) => m.id !== ctx.meId)?.handle ?? 'me';

  const write = (query: string) => {
    onSet(query);
    setAdding(false);
    setOpen(true);
    input.current?.focus();
  };
  const showChips = open && chips.length > 0 && !adding && values.length === 0;
  const showRow = open && (chips.length === 0 || adding) && values.length === 0;

  return (
    <div className="expense-search" role="search">
      <div className="expense-search__box">
        <div className="expense-search__field" data-open={open}>
          <SearchIcon className="icon expense-search__icon" />
          <input
            ref={input}
            id={id}
            type="search"
            className="expense-search__input"
            aria-label={t.expenses.list.search}
            aria-describedby={parsed.hints.length > 0 ? `${id}-hints` : undefined}
            placeholder={s.placeholder(example)}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="search"
            value={value}
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              onType(e.target.value);
              setAdding(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.preventDefault();
            }}
          />
          <button
            type="button"
            className="expense-search__toggle"
            aria-label={s.filters}
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          >
            <SlidersIcon className="icon" />
          </button>
        </div>
        {open && values.length > 0 ? (
          <div className="expense-search__values" role="listbox" aria-label={s.suggestions}>
            {values.map((v) => (
              <button
                key={v}
                type="button"
                role="option"
                aria-selected="false"
                className="search-token search-token--value"
                onClick={() => write(replaceWordBeingTyped(value, v))}
              >
                {v}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {parsed.hints.length > 0 ? (
        <div className="expense-search__hints" id={`${id}-hints`}>
          {parsed.hints.map((h) => {
            const { lead, code } = hintParts(h);
            return (
              <p key={hintText(h)} className="expense-search__hint" role="status">
                <InfoIcon className="icon" />
                <span>
                  {lead}
                  <code className="expense-search__code">{code}</code>
                </span>
              </p>
            );
          })}
        </div>
      ) : null}
      {showRow ? (
        <FilterRow
          count={adding ? chips.length : 0}
          onBack={() => setAdding(false)}
          onAdd={(token) => write(addToken(value, token))}
        />
      ) : null}
      {showChips ? (
        <ChipRow
          chips={chips}
          onRemove={(c) => write(removeSpan(value, c.start, c.end))}
          onAdd={() => setAdding(true)}
        />
      ) : null}
      {suggestion !== null ? (
        <OfferCard
          suggestion={suggestion}
          onUse={() => write(suggestion.query)}
          onClose={() => onDismiss(value)}
        />
      ) : null}
    </div>
  );
}

interface FilterRowProps {
  /** Filters already applied, while adding one more: shows the "‹ N filters" chip. */
  count: number;
  onBack: () => void;
  onAdd: (token: string) => void;
}

/** Mine, then the tokens that start an operator. */
function FilterRow({ count, onBack, onAdd }: FilterRowProps) {
  const s = t.search.panel;
  return (
    <div className="search-row" role="group" aria-label={s.filterRow}>
      {count > 0 ? (
        <button
          type="button"
          className="search-chip search-chip--back"
          aria-label={s.backToFilters(count)}
          onClick={onBack}
        >
          <ChevronLeftIcon className="icon" />
          {s.filterCount(count)}
        </button>
      ) : null}
      <button type="button" className="search-pick" onClick={() => onAdd('@me')}>
        {s.mine}
      </button>
      {s.tokens.map((token) => (
        <button
          key={token.text}
          type="button"
          className="search-token"
          title={token.help}
          aria-label={s.tokenLabel(token.text, token.help)}
          onClick={() => onAdd(token.text)}
        >
          {token.text}
        </button>
      ))}
    </div>
  );
}

/** The applied filters, each with its ×, then "+ Filter". */
function ChipRow(props: {
  chips: readonly QueryChip[];
  onRemove: (chip: QueryChip) => void;
  onAdd: () => void;
}) {
  const s = t.search.panel;
  return (
    <div className="search-row" role="group" aria-label={s.activeRow}>
      {props.chips.map((c) => (
        <span
          key={`${c.start}-${c.end}`}
          className="search-chip"
          data-error={c.error}
          data-raw={c.raw}
        >
          {c.error ? <AlertCircleIcon className="icon search-chip__alert" /> : null}
          <span className="search-chip__label">{c.label}</span>
          <button
            type="button"
            className="search-chip__remove"
            aria-label={s.removeFilter(c.label)}
            onClick={() => props.onRemove(c)}
          >
            <ChipCloseIcon className="icon" />
          </button>
        </span>
      ))}
      <button type="button" className="search-add" onClick={props.onAdd}>
        {s.addFilter}
      </button>
    </div>
  );
}

/** "Filter instead?": the operator a phrase looks like, with Use and a close button. */
function OfferCard(props: { suggestion: QuerySuggestion; onUse: () => void; onClose: () => void }) {
  const { suggestion } = props;
  return (
    <div className="search-offer">
      <SparkIcon className="icon search-offer__icon" />
      <p className="search-offer__text">
        {t.search.suggest.title} <strong>{suggestion.label}</strong>
        <span className="search-offer__query">{suggestion.query}</span>
      </p>
      <button type="button" className="search-offer__use" onClick={props.onUse}>
        {t.search.suggest.use}
      </button>
      <button
        type="button"
        className="search-offer__close"
        aria-label={t.search.suggest.close}
        onClick={props.onClose}
      >
        <CloseIcon className="icon" />
      </button>
    </div>
  );
}
