import { useId, useState, type ReactNode } from 'react';
import type { ProjectionState } from '@balance/core';
import { BottomSheet } from '../../components/BottomSheet';
import { CategoryTile } from '../../components/CategoryTile';
import { MemberAvatar } from '../../components/MemberAvatar';
import { PillActions } from '../../components/PillActions';
import { Segments } from '../../components/Segments';
import { SearchIcon, TickIcon } from '../../components/icons';
import { useModal } from '../../components/useModal';
import { categoryVisual } from '../../components/category-visual';
import { memberTones } from '../../features/expenses/data';
import {
  DATE_MODES,
  dateOperatorOf,
  datePickedOf,
  isHalf,
  isInside,
  pickedOf,
  pickOfPreset,
  pickOperator,
  pickText,
  KINDS,
  presetsOf,
  rangeOutside,
  tapDay,
  withMode,
  withoutPicked,
  withPicks,
  type DatePick,
  type ParsedQuery,
  type PickKey,
  type QueryContext,
} from '../../features/expenses/query';
import type { SearchWords } from './SearchPanel';
import { t } from '../../i18n';
import { shiftMonth } from '../../group/format';
import { longDay, MonthCalendar } from '../../components/form/MonthCalendar';
import '../../styles/category-picker.css';
import '../../styles/filter-sheet.css';
import '../../styles/date-sheet.css';

/*
 * The sheets of the Expenses filter row (gaps 54 and 60): Category and Paid by (boards
 * ExpensesFilterCategory, ExpensesFilterPaidBy) and Date (board ExpensesDatePicker). Each reads
 * the operators the query holds, shows what the new pick reads as, the operator it writes and how
 * many expenses that shows, then Clear and Show N. Escape or × closes without a change.
 */

interface SheetProps {
  words: SearchWords;
  ctx: QueryContext;
  state: ProjectionState;
  query: string;
  parsed: ParsedQuery;
  /** How many rows a query shows. */
  countOf: (query: string) => number;
  onSet: (query: string) => void;
  onClose: () => void;
}

/** One row of the Category or Paid by sheet. `short` is the name the readback uses. */
interface Option {
  id: string;
  name: string;
  short: string;
  /** The line under the name: a category's sub-categories. */
  sub?: string;
  lead: ReactNode;
}

/** The sheet's title, by the operator it writes. */
const TITLES: Record<PickKey, string> = {
  in: t.common.category,
  paid: t.common.paidBy,
  by: t.search.panel.by,
  kind: t.search.panel.kind,
};

/** The Category, Paid by, By or Kind sheet: tick boxes with counts; several ticks write one OR. */
export function PickSheet(props: SheetProps & { pick: PickKey }) {
  const { pick, ctx, query } = props;
  const s = t.search.sheet;
  const uid = useId();
  const picked = pickedOf(props.parsed, pick, ctx);
  const [ticked, setTicked] = useState<readonly string[]>(picked.ids);
  const [find, setFind] = useState('');
  const rest = withoutPicked(query, picked);
  const countWith = (id: string) => {
    const operator = pickOperator(pick, id, ctx);
    return props.countOf(rest === '' ? operator : `${rest} ${operator}`);
  };
  // The Category sheet lists the categories the group has used, and any the search picks already.
  const options =
    pick === 'in'
      ? categoryOptions(props.state, ctx).filter(
          (o) => picked.ids.includes(o.id) || props.countOf(pickOperator(pick, o.id, ctx)) > 0,
        )
      : pick === 'kind'
        ? kindOptions()
        : memberOptions(props.state, ctx);
  // Ticks keep the order of the list, so the operator reads the same however they were made.
  const ids = options.filter((o) => ticked.includes(o.id)).map((o) => o.id);
  const needle = find.trim().toLocaleLowerCase();
  const shown = options.filter((o) =>
    `${o.name} ${o.sub ?? ''}`.toLocaleLowerCase().includes(needle),
  );
  const next = withPicks(query, picked, pick, ids, ctx);
  const names = t.search.chips.or(ids.map((id) => options.find((o) => o.id === id)?.short ?? id));

  return (
    <BottomSheet {...useSheet(props.onClose)} titleId={uid} title={TITLES[pick]}>
      {pick === 'in' ? (
        <label className="filter-sheet__search">
          <SearchIcon className="icon" />
          <input
            type="search"
            aria-label={t.common.searchCategories}
            placeholder={t.common.searchCategories}
            autoComplete="off"
            enterKeyHint="search"
            value={find}
            onChange={(e) => setFind(e.target.value)}
          />
        </label>
      ) : null}
      <div className="filter-sheet__list pick-list" role="group" aria-labelledby={uid}>
        {shown.map((o) => {
          const count = countWith(o.id);
          const checked = ticked.includes(o.id);
          return (
            <button
              key={o.id}
              type="button"
              role="checkbox"
              aria-checked={checked}
              aria-label={s.optionLabel(o.name, props.words.count(count))}
              className="filter-sheet__row choice-row"
              onClick={() =>
                setTicked(checked ? ticked.filter((x) => x !== o.id) : [...ticked, o.id])
              }
            >
              {o.lead}
              <span className="filter-sheet__name" aria-hidden="true">
                <span className="filter-sheet__label">{o.name}</span>
                {o.sub ? <span className="filter-sheet__sub">{o.sub}</span> : null}
              </span>
              <span className="text-meta" aria-hidden="true">
                {count}
              </span>
              <span className="filter-sheet__box" aria-hidden="true">
                {checked ? <TickIcon className="icon" /> : null}
              </span>
            </button>
          );
        })}
        {shown.length === 0 ? <p className="empty-line">{s.noCategory}</p> : null}
      </div>
      <Foot
        words={props.words}
        readback={ids.length === 0 ? null : readbackOf(pick, names)}
        operator={pickText(pick, ids, ctx)}
        total={props.countOf(next)}
        onClear={() => setTicked([])}
        onShow={() => props.onSet(next)}
        onClose={props.onClose}
      />
    </BottomSheet>
  );
}

/** Top-level categories in picker order, each with its sub-categories named under it. */
function categoryOptions(state: ProjectionState, ctx: QueryContext): Option[] {
  return ctx.categories
    .filter((c) => c.parentId === null)
    .map((c) => ({
      id: c.id,
      name: c.label,
      short: c.label,
      sub: ctx.categories
        .filter((sub) => sub.parentId === c.id)
        .map((sub) => sub.label)
        .join(', '),
      lead: <CategoryTile visual={categoryVisual(state, c.id)} size="sheet" />,
    }));
}

/** What the ticked names read as: "Paid by Ines or me", "By Ines", "Groceries", "Edits". */
function readbackOf(pick: PickKey, names: string): string {
  if (pick === 'paid') return t.search.chips.paid(names);
  return pick === 'by' ? t.search.chips.by(names) : names;
}

/** Expenses, Payments and Edits: the kinds of an Activity change. */
function kindOptions(): Option[] {
  return KINDS.map((kind) => ({
    id: kind,
    name: t.search.kinds[kind],
    short: t.search.kinds[kind],
    lead: null,
  }));
}

/** This device's member first ("Me (Marta)"), then the others in join order. */
function memberOptions(state: ProjectionState, ctx: QueryContext): Option[] {
  const tones = memberTones(state);
  const me = ctx.members.filter((m) => m.id === ctx.meId);
  return [...me, ...ctx.members.filter((m) => m.id !== ctx.meId)].map((m) => {
    const mine = m.id === ctx.meId;
    return {
      id: m.id,
      name: mine ? t.search.sheet.me(m.name) : m.name,
      short: mine ? t.search.chips.me : m.name,
      lead: <MemberAvatar name={m.name} index={tones.get(m.id) ?? 0} size="row" />,
    };
  });
}

/**
 * The Date sheet: Range, Day, After or Before; quick picks; a month calendar with a dot on days
 * that have expenses (board ExpensesDatePicker).
 */
export function DateSheet(props: SheetProps & { expenseDays: ReadonlySet<string> }) {
  const d = t.search.dateSheet;
  const { today } = props.ctx;
  const uid = useId();
  const { pick: start, picked } = datePickedOf(props.parsed);
  const [pick, setPick] = useState<DatePick>(start ?? { mode: 'range', from: null, to: null });
  const [month, setMonth] = useState(() => (pick.from ?? today).slice(0, 7));
  const half = isHalf(pick);
  // A half range reads back as its first day, but Show waits for the last one.
  const operator = dateOperatorOf(half ? { ...pick, mode: 'day' } : pick, today);
  const next = [withoutPicked(props.query, picked), operator].filter((x) => x !== '').join(' ');
  const total = props.countOf(next);
  const outside = rangeOutside(pick, month);

  return (
    <BottomSheet
      {...useSheet(props.onClose)}
      titleId={uid}
      title={t.common.date}
      className="date-sheet"
    >
      <Segments
        label={d.modesLabel}
        look="large"
        options={DATE_MODES}
        value={pick.mode}
        name={(mode) => d.modes[mode]}
        onChange={(mode) => setPick(withMode(pick, mode))}
      />
      <div role="group" aria-label={t.common.quickPicks} className="date-sheet__presets">
        {presetsOf(pick.mode).map((preset) => (
          <button
            key={preset}
            type="button"
            className="cat-chip"
            onClick={() => {
              const chosen = pickOfPreset(preset, pick.mode, today);
              setPick(chosen);
              setMonth((chosen.from ?? today).slice(0, 7));
            }}
          >
            {d.presets[preset]}
          </button>
        ))}
      </div>
      <MonthCalendar
        month={month}
        expenseDays={props.expenseDays}
        isEnd={(day) => day === pick.from || (pick.mode === 'range' && day === pick.to)}
        inside={(day) => isInside(pick, day)}
        onMove={(by) => setMonth(shiftMonth(month, by))}
        onTap={(day) => setPick(tapDay(pick, day))}
        note={
          outside.startsBefore === null && outside.endsAfter === null ? null : (
            <p className="text-fine date-sheet__outside">
              <span>{outside.startsBefore ? d.startsOn(longDay(outside.startsBefore)) : ''}</span>
              <span>{outside.endsAfter ? d.endsOn(longDay(outside.endsAfter)) : ''}</span>
            </p>
          )
        }
      />
      <Foot
        words={props.words}
        readback={dateReadback(pick)}
        operator={operator}
        total={total}
        waiting={half}
        onClear={() => setPick({ mode: pick.mode, from: null, to: null })}
        onShow={() => props.onSet(next)}
        onClose={props.onClose}
      />
    </BottomSheet>
  );
}

/** "Wed 3 Jun – Sun 7 Jun", "After Wed 3 Jun": what a date pick reads as. */
function dateReadback(pick: DatePick): string | null {
  const d = t.search.dateSheet;
  if (pick.from === null) return null;
  const from = longDay(pick.from);
  if (pick.mode === 'after') return d.after(from);
  if (pick.mode === 'before') return d.before(from);
  if (pick.mode === 'day' || pick.to === pick.from) return from;
  return pick.to === null ? d.pickEnd(from) : d.range(from, longDay(pick.to));
}

/** The modal props of a filter sheet: × and Escape close it without a change. */
function useSheet(onClose: () => void) {
  const { rootRef, keepRef, onKeyDown } = useModal<HTMLButtonElement>(onClose, false);
  return {
    modal: { rootRef, onKeyDown },
    closeLabel: t.common.close,
    closeRef: keepRef,
    onClose,
  };
}

/**
 * What the pick reads as, the operator it writes and how many expenses that shows, then Clear
 * and Show N. A date pick that shows nothing says so, and a half range waits for its last day.
 */
function Foot(props: {
  words: SearchWords;
  readback: string | null;
  operator: string;
  total: number;
  waiting?: boolean;
  onClear: () => void;
  onShow: () => void;
  onClose: () => void;
}) {
  const w = props.words;
  const dated = props.waiting !== undefined;
  const none = dated && !props.waiting && props.total === 0;
  return (
    <>
      {props.readback === null ? null : (
        <div className="filter-sheet__readback" role="status">
          <span className="filter-sheet__readback-text">
            <span className="filter-sheet__readback-label">{props.readback}</span>
            {props.operator === '' ? null : (
              <code className="text-meta filter-sheet__readback-op">{props.operator}</code>
            )}
          </span>
          <span className={none ? 'text-meta filter-sheet__count--none' : 'text-meta'}>
            {none ? w.none : w.count(props.total)}
          </span>
        </div>
      )}
      <PillActions
        way={{ label: t.search.sheet.clear, onClick: props.onClear }}
        main={{
          label: none && props.operator !== '' ? w.showNone : w.show(props.total),
          disabled: props.waiting === true || (none && props.operator !== ''),
          onClick: () => {
            props.onShow();
            props.onClose();
          },
        }}
      />
    </>
  );
}
