import { lazy, Suspense, useId, useRef, useState } from 'react';
import type { ProjectionState } from '@balance/core';
import { t } from '../../i18n';
import '../../styles/chip.css';
import { SearchBar } from '../../components/SearchBar';
import {
  AlertCircleIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChipCloseIcon,
  CloseIcon,
  InfoIcon,
  SlidersIcon,
  SparkIcon,
} from '../../components/icons';
import {
  addToken,
  datePickedOf,
  hintParts,
  parseSearch,
  pickedOf,
  queryChips,
  removeSpan,
  replaceWordBeingTyped,
  suggestFilter,
  valueSuggestions,
  type ParsedQuery,
  type PickKey,
  type QueryChip,
  type QueryContext,
} from '../../features/expenses/query';

// The filter sheets load when first opened: they stay out of the start bundle.
const PickSheet = lazy(() => import('./FilterSheets').then((m) => ({ default: m.PickSheet })));
const DateSheet = lazy(() => import('./FilterSheets').then((m) => ({ default: m.DateSheet })));

/** The sheet a filter-row chip opens: Category, Paid by, By, Kind or Date. */
export type SheetKey = PickKey | 'date';

/** What one searched list says: its field, filter row and counts (Expenses, Activity). */
export type SearchWords = (typeof t.search.lists)[keyof typeof t.search.lists];

interface SearchPanelProps {
  words: SearchWords;
  /** The chips of the filter row that open a sheet, in order. */
  sheets: readonly SheetKey[];
  /** The days that have rows: the Date sheet marks them. */
  days: ReadonlySet<string>;
  state: ProjectionState;
  ctx: QueryContext;
  /** How many rows a query shows: the counts of the filter sheets. */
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
 * The search of a list, Expenses or Activity (boards Expenses, SearchB, SearchBApplied): the field with the
 * Filters button, then, while open, the value suggestions while a member or category is typed,
 * the filter row or the applied filters as chips, hints about what was read in its own way
 * (gap 55), and the "Filter instead?" card.
 */
export function SearchPanel(props: SearchPanelProps) {
  const { ctx, value } = props;
  const s = t.search.panel;
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(value.trim() !== '');
  const [adding, setAdding] = useState(false);
  const [sheet, setSheet] = useState<SheetKey | null>(null);

  const parsed = parseSearch(value, ctx);
  const chips = queryChips(parsed, value, ctx);
  const values = open ? valueSuggestions(value, ctx) : [];
  const suggestion = props.dismissed === value ? null : suggestFilter(value, ctx);
  const example = ctx.members.find((m) => m.id !== ctx.meId)?.handle ?? 'me';

  const set = (query: string) => {
    props.onSet(query);
    setAdding(false);
  };
  const write = (query: string) => {
    set(query);
    setOpen(true);
    input.current?.focus();
  };
  // A chip of a sheet's operators reopens that sheet; any other chip selects its words (gap 60).
  const editChip = (chip: QueryChip) => {
    const key = sheetOf(chip, parsed, ctx, props.sheets);
    if (key !== null) setSheet(key);
    else {
      input.current?.focus();
      input.current?.setSelectionRange(chip.start, chip.end);
    }
  };
  const rows = open && values.length === 0;
  const sheetProps = { ...props, query: value, parsed, onSet: set, onClose: () => setSheet(null) };

  return (
    <SearchBar
      label={props.words.label}
      placeholder={props.words.placeholder(example)}
      value={value}
      inputRef={input}
      id={id}
      describedBy={parsed.hints.length > 0 ? `${id}-hints` : undefined}
      open={open}
      onFocus={() => setOpen(true)}
      onChange={(query) => {
        props.onType(query);
        setAdding(false);
      }}
      end={
        <button
          type="button"
          className="expense-search__toggle"
          aria-label={s.filters}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <SlidersIcon className="icon" />
        </button>
      }
    >
      <ValueList values={values} onPick={(v) => write(replaceWordBeingTyped(value, v))} />
      <Hints id={`${id}-hints`} hints={parsed.hints} />
      {rows && (chips.length === 0 || adding) ? (
        <FilterRow
          words={props.words}
          sheets={props.sheets}
          count={adding ? chips.length : 0}
          onBack={() => setAdding(false)}
          onAdd={(token) => write(addToken(value, token))}
          onSheet={setSheet}
        />
      ) : null}
      {rows && chips.length > 0 && !adding ? (
        <ChipRow
          chips={chips}
          onRemove={(c) => write(removeSpan(value, c.start, c.end))}
          onEdit={editChip}
          onAdd={() => setAdding(true)}
        />
      ) : null}
      {sheet === null ? null : (
        <Suspense fallback={null}>
          {sheet === 'date' ? (
            <DateSheet {...sheetProps} expenseDays={props.days} />
          ) : (
            <PickSheet {...sheetProps} pick={sheet} />
          )}
        </Suspense>
      )}
      {suggestion === null ? null : (
        <OfferCard
          label={suggestion.label}
          query={suggestion.query}
          onUse={() => write(suggestion.query)}
          onClose={() => props.onDismiss(value)}
        />
      )}
    </SearchBar>
  );
}

/** Whole operators that finish the word being typed: `paid:ti` offers `paid:tiago`. */
function ValueList(props: { values: readonly string[]; onPick: (value: string) => void }) {
  if (props.values.length === 0) return null;
  return (
    <div className="expense-search__values" role="listbox" aria-label={t.search.panel.suggestions}>
      {props.values.map((v) => (
        <button
          key={v}
          type="button"
          role="option"
          aria-selected="false"
          className="text-meta search-token search-token--value"
          onClick={() => props.onPick(v)}
        >
          {v}
        </button>
      ))}
    </div>
  );
}

/** Notes under the field about what the search read in its own way (gap 55). */
function Hints({ id, hints }: { id: string; hints: ParsedQuery['hints'] }) {
  if (hints.length === 0) return null;
  return (
    <div className="expense-search__hints" id={id}>
      {hints.map((hint) => {
        const { lead, code } = hintParts(hint);
        return (
          <p key={lead + code} className="expense-search__hint" role="status">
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

/** "Filter instead?": the operator a phrase looks like, with Use and a close button. */
function OfferCard(props: {
  label: string;
  query: string;
  onUse: () => void;
  onClose: () => void;
}) {
  return (
    <div className="search-offer">
      <SparkIcon className="icon search-offer__icon" />
      <p className="search-offer__text">
        {t.search.suggest.title} <strong>{props.label}</strong>
        <span className="text-meta search-offer__query">{props.query}</span>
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

/** The sheet whose operators make up a chip, or null. */
function sheetOf(
  chip: QueryChip,
  parsed: ParsedQuery,
  ctx: QueryContext,
  sheets: readonly SheetKey[],
): SheetKey | null {
  const spans = (key: SheetKey) =>
    key === 'date' ? datePickedOf(parsed).picked.spans : pickedOf(parsed, key, ctx).spans;
  return sheets.find((key) => spans(key).some((sp) => sp.start === chip.start)) ?? null;
}

/** Mine, then the chips that open a sheet, then the tokens that start an operator. */
function FilterRow(props: {
  words: SearchWords;
  sheets: readonly SheetKey[];
  /** Filters already applied, while adding one more: shows the "‹ N filters" chip. */
  count: number;
  onBack: () => void;
  onAdd: (token: string) => void;
  onSheet: (key: SheetKey) => void;
}) {
  const s = t.search.panel;
  const names = {
    in: t.common.category,
    paid: t.common.paidBy,
    by: s.by,
    kind: s.kind,
    date: t.common.date,
  };
  return (
    <div className="search-row" role="group" aria-label={props.words.filterRow}>
      {props.count > 0 ? (
        <button
          type="button"
          className="search-chip search-chip--back"
          aria-label={s.backToFilters(props.count)}
          onClick={props.onBack}
        >
          <ChevronLeftIcon className="icon" />
          {s.filterCount(props.count)}
        </button>
      ) : null}
      <button type="button" className="search-pick" onClick={() => props.onAdd('@me')}>
        {s.mine}
      </button>
      {props.sheets.map((key) => (
        <button
          key={key}
          type="button"
          className="search-pick search-pick--menu"
          aria-haspopup="dialog"
          onClick={() => props.onSheet(key)}
        >
          {names[key]}
          <ChevronDownIcon className="icon" />
        </button>
      ))}
      {props.words.tokens.map((token) => (
        <button
          key={token.text}
          type="button"
          className="text-meta search-token"
          title={token.help}
          aria-label={s.tokenLabel(token.text, token.help)}
          onClick={() => props.onAdd(token.text)}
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
