import { lazy, Suspense, useId, useMemo, useRef, useState } from 'react';
import type { ProjectionState } from '@balance/core';
import { t } from '../../i18n';
import {
  AlertCircleIcon,
  ChevronDownIcon,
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
  type ParsedQuery,
  type QueryChip,
  type QueryContext,
  type QueryHint,
  type QuerySuggestion,
} from '../../features/expenses/query';
import {
  addToken,
  replaceWordBeingTyped,
  valueSuggestions,
} from '../../features/expenses/query/typing';
import { datePickedOf } from '../../features/expenses/query/date-pick';
import { pickedOf, type PickKey } from '../../features/expenses/query/pick';

// The Category and Paid by sheets load when first opened: they stay out of the start bundle.
const PickSheet = lazy(() => import('./PickSheet').then((m) => ({ default: m.PickSheet })));
const DateSheet = lazy(() => import('./DateSheet'));

/** The sheet a filter-row chip opens: Category, Paid by or Date. */
type SheetKey = PickKey | 'date';

interface SearchPanelProps {
  state: ProjectionState;
  ctx: QueryContext;
  /** How many expenses a query shows: the counts of the Category and Paid by sheets. */
  countOf: (query: string) => number;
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
export function SearchPanel(props: SearchPanelProps) {
  const { ctx, value, onType, onSet, dismissed, onDismiss } = props;
  const s = t.search.panel;
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(value.trim() !== '');
  const [adding, setAdding] = useState(false);
  const [sheet, setSheet] = useState<SheetKey | null>(null);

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
  // A chip of a sheet's operators reopens that sheet; any other chip selects its words (gap 60).
  const editChip = (chip: QueryChip) => {
    const key = sheetOf(chip, parsed, ctx);
    if (key !== null) setSheet(key);
    else {
      input.current?.focus();
      input.current?.setSelectionRange(chip.start, chip.end);
    }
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
          <ValueList values={values} onPick={(v) => write(replaceWordBeingTyped(value, v))} />
        ) : null}
      </div>
      {parsed.hints.length > 0 ? <Hints id={`${id}-hints`} hints={parsed.hints} /> : null}
      {showRow ? (
        <FilterRow
          count={adding ? chips.length : 0}
          onBack={() => setAdding(false)}
          onAdd={(token) => write(addToken(value, token))}
          onSheet={setSheet}
        />
      ) : null}
      {showChips ? (
        <ChipRow
          chips={chips}
          onRemove={(c) => write(removeSpan(value, c.start, c.end))}
          onEdit={editChip}
          onAdd={() => setAdding(true)}
        />
      ) : null}
      {sheet === null ? null : (
        <OpenSheet
          sheet={sheet}
          state={props.state}
          ctx={ctx}
          query={value}
          parsed={parsed}
          countOf={props.countOf}
          onSet={(query) => {
            onSet(query);
            setAdding(false);
          }}
          onClose={() => setSheet(null)}
        />
      )}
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

/** The Category, Paid by or Date sheet of the filter row. */
function OpenSheet(props: {
  sheet: SheetKey;
  state: ProjectionState;
  ctx: QueryContext;
  query: string;
  parsed: ParsedQuery;
  countOf: (query: string) => number;
  onSet: (query: string) => void;
  onClose: () => void;
}) {
  const { sheet, ...rest } = props;
  return (
    <Suspense fallback={null}>
      {sheet === 'date' ? (
        <DateSheet {...rest} today={props.ctx.today} expenseDays={expenseDaysOf(props.state)} />
      ) : (
        <PickSheet {...rest} pick={sheet} />
      )}
    </Suspense>
  );
}

/** Whole operators that finish the word being typed (`paid:ti` offers `paid:tiago`). */
function ValueList({ values, onPick }: { values: readonly string[]; onPick: (v: string) => void }) {
  return (
    <div className="expense-search__values" role="listbox" aria-label={t.search.panel.suggestions}>
      {values.map((v) => (
        <button
          key={v}
          type="button"
          role="option"
          aria-selected="false"
          className="search-token search-token--value"
          onClick={() => onPick(v)}
        >
          {v}
        </button>
      ))}
    </div>
  );
}

/** The sheet whose operators make up a chip, or null. */
function sheetOf(chip: QueryChip, parsed: ParsedQuery, ctx: QueryContext): SheetKey | null {
  for (const key of ['in', 'paid'] as const) {
    if (pickedOf(parsed, key, ctx).spans.some((sp) => sp.start === chip.start)) return key;
  }
  const dates = datePickedOf(parsed).picked.spans;
  return dates.some((sp) => sp.start === chip.start) ? 'date' : null;
}

/** Days that have a live expense: the Date sheet puts a dot under them. */
function expenseDaysOf(state: ProjectionState): Set<string> {
  return new Set(
    Object.values(state.expenses)
      .filter((e) => !e.deleted)
      .map((e) => e.data.expense_date),
  );
}

/** Notes under the field about what the search read in its own way (gap 55). */
function Hints({ id, hints }: { id: string; hints: readonly QueryHint[] }) {
  return (
    <div className="expense-search__hints" id={id}>
      {hints.map((h) => {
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
  );
}

interface FilterRowProps {
  /** Filters already applied, while adding one more: shows the "‹ N filters" chip. */
  count: number;
  onBack: () => void;
  onAdd: (token: string) => void;
  onSheet: (key: SheetKey) => void;
}

/** Mine, Category and Paid by, then the tokens that start an operator. */
function FilterRow({ count, onBack, onAdd, onSheet }: FilterRowProps) {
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
      <button
        type="button"
        className="search-pick search-pick--menu"
        aria-haspopup="dialog"
        onClick={() => onSheet('in')}
      >
        {s.category}
        <ChevronDownIcon className="icon" />
      </button>
      <button
        type="button"
        className="search-pick search-pick--menu"
        aria-haspopup="dialog"
        onClick={() => onSheet('paid')}
      >
        {s.paidBy}
        <ChevronDownIcon className="icon" />
      </button>
      <button
        type="button"
        className="search-pick search-pick--menu"
        aria-haspopup="dialog"
        onClick={() => onSheet('date')}
      >
        {s.date}
        <ChevronDownIcon className="icon" />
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
  onEdit: (chip: QueryChip) => void;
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
          <button
            type="button"
            className="search-chip__label"
            aria-label={s.editFilter(c.label)}
            onClick={() => props.onEdit(c)}
          >
            {c.label}
          </button>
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
