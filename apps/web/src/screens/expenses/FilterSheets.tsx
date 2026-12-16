import { useId, useState, type ReactNode } from 'react';
import type { ProjectionState } from '@balance/core';
import { BottomSheet } from '../../components/BottomSheet';
import { CategoryTile } from '../../components/CategoryTile';
import { MemberAvatar } from '../../components/MemberAvatar';
import { SearchIcon, TickIcon } from '../../components/icons';
import { useModal } from '../../components/useModal';
import { categoryVisual } from '../../features/categories/visual';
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
import { memberTones } from '../../group/local';
import { t } from '../../i18n';
import { longDay, MonthCalendar, movedMonth } from './MonthCalendar';
import '../../styles/filter-sheet.css';
import '../../styles/date-sheet.css';

/*
 * The sheets of the Expenses filter row (gaps 54 and 60): Category and Paid by (boards
 * ExpensesFilterCategory, ExpensesFilterPaidBy) and Date (board ExpensesDatePicker). Each reads
 * the operators the query holds, shows what the new pick reads as, the operator it writes and how
 * many expenses that shows, then Clear and Show N. Escape or × closes without a change.
 */

interface SheetProps {
  ctx: QueryContext;
  state: ProjectionState;
  query: string;
  parsed: ParsedQuery;
  /** How many expenses a query shows. */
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

/** The Category or Paid by sheet: tick boxes with counts; several ticks write one OR. */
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
    <Sheet
      title={pick === 'in' ? t.common.category : t.common.paidBy}
      titleId={uid}
      onClose={props.onClose}
    >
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
      <div className="filter-sheet__list" role="group" aria-labelledby={uid}>
        {shown.map((o) => {
          const count = countWith(o.id);
          const checked = ticked.includes(o.id);
          return (
            <button
              key={o.id}
              type="button"
              role="checkbox"
              aria-checked={checked}
              aria-label={s.optionLabel(o.name, count)}
              className="filter-sheet__row"
              onClick={() =>
                setTicked(checked ? ticked.filter((x) => x !== o.id) : [...ticked, o.id])
              }
            >
              {o.lead}
              <span className="filter-sheet__name" aria-hidden="true">
                <span className="filter-sheet__label">{o.name}</span>
                {o.sub ? <span className="filter-sheet__sub">{o.sub}</span> : null}
              </span>
              <span className="filter-sheet__n" aria-hidden="true">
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
        readback={ids.length === 0 ? null : pick === 'in' ? names : t.search.chips.paid(names)}
        operator={pickText(pick, ids, ctx)}
        total={props.countOf(next)}
        onClear={() => setTicked([])}
        onShow={() => props.onSet(next)}
        onClose={props.onClose}
      />
    </Sheet>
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
      lead: (
        <MemberAvatar name={m.name} index={tones.get(m.id) ?? 0} className="filter-sheet__avatar" />
      ),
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
  const [y, m] = month.split('-').map(Number) as [number, number];
  const outside = rangeOutside(pick, y, m);

  return (
    <Sheet title={t.common.date} titleId={uid} className="date-sheet" onClose={props.onClose}>
      <div role="group" aria-label={d.modesLabel} className="date-sheet__modes">
        {DATE_MODES.map((mode) => (
          <button
            key={mode}
            type="button"
            aria-pressed={pick.mode === mode}
            onClick={() => setPick(withMode(pick, mode))}
          >
            {d.modes[mode]}
          </button>
        ))}
      </div>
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
        onMove={(by) => setMonth(movedMonth(month, by))}
        onTap={(day) => setPick(tapDay(pick, day))}
        note={
          outside.startsBefore === null && outside.endsAfter === null ? null : (
            <p className="date-sheet__outside">
              <span>{outside.startsBefore ? d.startsOn(longDay(outside.startsBefore)) : ''}</span>
              <span>{outside.endsAfter ? d.endsOn(longDay(outside.endsAfter)) : ''}</span>
            </p>
          )
        }
      />
      <Foot
        readback={dateReadback(pick)}
        operator={operator}
        total={total}
        waiting={half}
        onClear={() => setPick({ mode: pick.mode, from: null, to: null })}
        onShow={() => props.onSet(next)}
        onClose={props.onClose}
      />
    </Sheet>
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

function Sheet(props: {
  title: string;
  titleId: string;
  className?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const { rootRef, keepRef, onKeyDown } = useModal<HTMLButtonElement>(props.onClose, false);
  return (
    <BottomSheet
      modal={{ rootRef, onKeyDown }}
      titleId={props.titleId}
      title={props.title}
      closeLabel={t.common.close}
      closeRef={keepRef}
      className={props.className}
      onClose={props.onClose}
    >
      {props.children}
    </BottomSheet>
  );
}

/**
 * What the pick reads as, the operator it writes and how many expenses that shows, then Clear
 * and Show N. A date pick that shows nothing says so, and a half range waits for its last day.
 */
function Foot(props: {
  readback: string | null;
  operator: string;
  total: number;
  waiting?: boolean;
  onClear: () => void;
  onShow: () => void;
  onClose: () => void;
}) {
  const s = t.search.sheet;
  const d = t.search.dateSheet;
  const dated = props.waiting !== undefined;
  const none = dated && !props.waiting && props.total === 0;
  return (
    <>
      {props.readback === null ? null : (
        <div className="filter-sheet__readback" role="status">
          <span className="filter-sheet__readback-text">
            <span className="filter-sheet__readback-label">{props.readback}</span>
            {props.operator === '' ? null : (
              <code className="filter-sheet__readback-op">{props.operator}</code>
            )}
          </span>
          <span
            className={
              none ? 'filter-sheet__count filter-sheet__count--none' : 'filter-sheet__count'
            }
          >
            {none ? d.noExpenses : s.count(props.total)}
          </span>
        </div>
      )}
      <div className="filter-sheet__actions">
        <button type="button" className="filter-sheet__clear" onClick={props.onClear}>
          {s.clear}
        </button>
        <button
          type="button"
          className="filter-sheet__show"
          disabled={props.waiting === true || (none && props.operator !== '')}
          onClick={() => {
            props.onShow();
            props.onClose();
          }}
        >
          {none && props.operator !== '' ? d.showNone : s.show(props.total)}
        </button>
      </div>
    </>
  );
}
