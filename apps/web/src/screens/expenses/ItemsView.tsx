import { itemNumbers, type AmountError, parseAmountText } from '@balance/core';
import { AddRow, Card } from '../../components/Card';
import { Fragment, useRef, useState, type ReactNode } from 'react';
import type { PresetRecord } from '@balance/core';
import { MAX_RECEIPT_ITEMS } from '@balance/schema';
import { MemberAvatar } from '../../components/MemberAvatar';
import { MemberChip } from '../../components/MemberChip';
import { snapToMiddle, snapToTop } from '../../components/into-view';
import { PencilIcon } from '../../components/icons';
import { PrintedName } from '../../components/PrintedName';
import { Tick } from '../../components/Tick';
import { formatAmount, formatPlain } from '../../components/money';
import {
  countOf,
  type ExtraKey,
  type ExtraKind,
  hadBy,
  type ItemLineDraft,
  itemLineProblems,
  printedBeside,
  itemsAtLimit,
  type ItemsDraft,
  itemsGap,
  type ItemsGap,
  type ItemsOpen,
  lineAfterDelete,
  linePrice,
  newItemLine,
  patchedLine,
  pickedExtra,
  pricesSum,
  receiptNote,
  rowMark,
  rowToggles,
  type SplitEvaluation,
  tidiedFor,
  toggledItem,
} from '../../features/expenses/split';
import { useWide } from '../../features/layout/wide';
import type { MemberOption } from '../../features/expenses/data';
import { whoText } from '../../features/receipt-assign/model';
import { t } from '../../i18n';
import { isolateRtl } from '../../i18n/rtl';
import { AddExtra, ExtraRows } from './ItemsExtras';
import { type ItemSearchState, useDesk } from '../scan/ScanDesk';
import { ItemSearch } from './ItemSearch';
import { ItemSheet, saveOf } from './ItemSheet';
import { WhoHadIt } from './WhoHadIt';
import { amountMessage, itemNameMessage } from '../../components/form/messages';
import '../../styles/chip.css';
import '../../styles/items-view.css';

/** What is open on an items screen, and its search. */
export type ItemsState = ReturnType<typeof useItemsState>;

/** `beside`: the receipt shows beside the items on a wide window (a scan's). */
export function useItemsState(first: ItemsOpen, beside: boolean, search?: ItemSearchState) {
  const [open, setOpen] = useState(first);
  const openId = open !== null && 'line' in open ? open.line : null;
  return { open, setOpen, openId, desk: useDesk(openId, beside, search) };
}

/** What a scan shows on its items: why a line needs a look, and what each reader found. */
interface ScannedLines {
  flagsOf: (line: ItemLineDraft) => ReactNode;
  /** The lines only one reader found, shown after the line `afterId` (null: at the top). */
  ghostsAfter: (afterId: string | null) => ReactNode;
  readsOf: (line: ItemLineDraft) => ReactNode;
  combineOf: (line: ItemLineDraft) => ReactNode;
  /** Under the items: asking for the names the app does not know. */
  names: ReactNode;
}

/** What a footer says of the items: what the chosen people have, and the items to the amount. */
export interface ItemsFigures {
  chosen: readonly MemberOption[];
  mine: number;
  receiptSum: number;
  gap: ItemsGap;
}

interface ItemsViewProps {
  state: ItemsState;
  items: ItemsDraft;
  /** Everyone who can have an item, in group order. */
  members: readonly MemberOption[];
  tones: ReadonlyMap<string, number>;
  meId: string;
  evaluation: SplitEvaluation;
  /** The amount the items have to reach, or null for none. */
  total: number | null;
  currency: string;
  /** `open` is the row that stays open after the change. */
  onChange: (items: ItemsDraft, open: ItemsOpen) => void;
  /** Where an item was read on the receipt's pictures. */
  placesOf: (line: ItemLineDraft) => ReactNode;
  /** The group's presets, to share one item as a preset splits. */
  presets: readonly PresetRecord[];
  header: ReactNode;
  /** The expense's name, beside "Choosing items for". */
  receiptName?: string;
  /** Over the people: what is wrong, or changed elsewhere. */
  notices?: ReactNode;
  scanned?: ScannedLines;
  /** Under the charges. */
  more?: (figures: ItemsFigures) => ReactNode;
  footer: (figures: ItemsFigures) => ReactNode;
}

/**
 * The one items screen: tap people to choose them or not, tap items to give them to everyone
 * chosen, and type new items in with "+ Add item". Scanned receipt (board ScanItemsList), Assign
 * items over the expense form (ScanManual) and of a saved receipt (Scan) each bring their header,
 * their footer and what only they have.
 */
export function ItemsView(props: ItemsViewProps) {
  const { items, members, evaluation, total, currency, scanned } = props;
  const { desk, openId } = props.state;
  const { chosen, chosenIds, choose } = useChosen(members, props.meId);
  const row = useOpenRow(items, currency, props.onChange, props.state);
  const { editing, tidy, setOpen } = row;
  const openLine =
    editing === null
      ? undefined
      : (editing.draft ?? items.lines.find((l) => l.id === editing.line));
  const { mine, receiptSum } = useSums(items, evaluation, chosenIds, currency);
  const gap = itemsGap(total, receiptSum);
  const figures = { chosen, mine, receiptSum, gap };

  return (
    <section aria-labelledby="screen-title" className="items-view">
      {props.header}
      {props.notices}
      <People {...props} chosenIds={chosenIds} onChoose={choose} search={desk.search} />
      <Card
        id="items-view-whose"
        title={t.sheets.items.itemsOf}
        action={<ItemsSum sum={receiptSum} gap={gap} total={total} currency={currency} />}
      >
        <ul aria-labelledby="items-view-whose" className="split-card__rows">
          <ItemRows
            items={items}
            evaluation={evaluation}
            chosenIds={chosenIds}
            currency={currency}
            tones={props.tones}
            openId={openId}
            desk={desk}
            scanned={scanned}
            onEdit={(id) => setOpen({ line: id })}
            onToggle={(id) => {
              setOpen(null, toggledItem(tidy(items), id, chosenIds, members));
            }}
            onToggleMember={(id, memberId) =>
              props.onChange(toggledItem(tidy(items), id, [memberId], members), row.open)
            }
            members={members}
          />
          {scanned?.names}
          <li>
            <AddRow label={t.sheets.items.add} disabled={row.atLimit} onClick={row.add} />
          </li>
        </ul>
      </Card>
      <ChargesCard
        {...props}
        onChange={(next) => props.onChange(next, row.open)}
        open={row.extra}
        onOpen={(key, from) => setOpen(key === null ? null : { extra: key }, from)}
        onPick={row.pick}
        onMenu={() => setOpen(null)}
      />
      {row.atLimit ? <LimitReached /> : null}
      {props.more?.(figures)}
      {props.footer(figures)}
      {openLine === undefined ? null : (
        <ItemSheet
          line={openLine}
          onSave={row.save}
          nameError={sheetNameError(openLine, evaluation, currency)}
          currency={currency}
          taxGroups={items.taxGroups ?? []}
          places={props.placesOf(openLine)}
          reads={scanned?.readsOf(openLine)}
          combine={scanned?.combineOf(openLine)}
          panelTarget={desk.desk?.panel}
          who={
            <WhoHadIt
              id="item-who-title"
              line={openLine}
              quantity={itemNumbers(openLine, currency).quantity}
              members={members}
              tones={props.tones}
              presets={props.presets}
              onPatch={row.patchOpen}
              chips={desk.wide}
            />
          }
          onPatch={row.patchOpen}
          onDelete={() => row.remove(openLine.id)}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}

/** "20 items", at the end of the header. */
export const ItemsCount = ({ count }: { count: number }) => (
  <span className="text-meta items-view__count">{t.sheets.items.count(count)}</span>
);

const LimitReached = () => (
  <p className="field__hint" role="status">
    {t.expenses.items.limitReached(MAX_RECEIPT_ITEMS)}
  </p>
);

/** The people that items are chosen for, `meId` at first; a tap on a chip adds or drops one. */
function useChosen(members: readonly MemberOption[], meId: string) {
  const [pickedIds, setPickedIds] = useState<readonly string[]>([meId]);
  // Someone who left the list is no longer chosen.
  const chosen = members.filter((m) => pickedIds.includes(m.id));
  const chosenIds = chosen.map((m) => m.id);
  const choose = (id: string) =>
    setPickedIds(chosenIds.includes(id) ? chosenIds.filter((x) => x !== id) : [...chosenIds, id]);
  return { chosen, chosenIds, choose };
}

/** The Charges card: tax, tip, fees and discount, and "Add tax, tip or charge" (ScanItemsAssign). */
function ChargesCard(
  props: Omit<ItemsViewProps, 'onChange'> & {
    onChange: (items: ItemsDraft) => void;
    open: ExtraKey | null;
    onOpen: (key: ExtraKey | null, from?: ItemsDraft) => void;
    onPick: (kind: ExtraKind) => void;
    onMenu: () => void;
  },
) {
  return (
    <Card id="items-view-charges" title={t.assign.charges}>
      <ul aria-labelledby="items-view-charges" className="split-card__rows">
        <ExtraRows
          items={props.items}
          currency={props.currency}
          members={props.members}
          meId={props.meId}
          tones={props.tones}
          open={props.open}
          onOpen={props.onOpen}
          onChange={props.onChange}
        />
        <li>
          <AddExtra
            items={props.items}
            currency={props.currency}
            onPick={props.onPick}
            onMenu={props.onMenu}
          />
        </li>
      </ul>
    </Card>
  );
}

/**
 * What is open: a new item ("+ Add item"), an item being changed, or an extra; one at a time.
 * Closing it drops an unsaved new item and extras left with no amount.
 */
function useOpenRow(
  items: ItemsDraft,
  currency: string,
  onChange: ItemsViewProps['onChange'],
  { open, setOpen: setOpenState }: ItemsState,
) {
  const editing = open !== null && 'line' in open ? open : null;
  const extra = open !== null && 'extra' in open ? open.extra : null;
  // A tax line about to open keeps its group.
  const tidy = (from: ItemsDraft, next: ItemsOpen = null) => tidiedFor(from, currency, next);
  const setOpen = (next: ItemsOpen, from: ItemsDraft = items) => {
    onChange(tidy(from, next), next);
    setOpenState(next);
  };
  const atLimit = itemsAtLimit(items);
  // A new item holds its changes until it is saved; a kept one takes them at once.
  const patchOpen = (patch: Partial<ItemLineDraft>) => {
    if (editing === null) return;
    const draft = editing.draft;
    if (draft !== undefined) return setOpenState({ line: draft.id, draft: { ...draft, ...patch } });
    onChange(patchedLine(items, editing.line, patch), open);
  };
  const save = saveOf(editing?.draft, currency, () => {
    if (editing?.draft === undefined) return;
    setOpenState(null);
    onChange({ ...items, lines: [...items.lines, editing.draft] }, null);
  });
  const add = () => {
    if (atLimit) return;
    const line = newItemLine();
    setOpen({ line: line.id, draft: line });
  };
  // On a wide window the next item opens, so deleting a run needs no trip back to it.
  const wide = useWide();
  const remove = (id: string) => {
    const after = wide ? lineAfterDelete(items.lines, id) : null;
    const next = after === null ? null : { line: after };
    setOpenState(next);
    onChange({ ...items, lines: items.lines.filter((l) => l.id !== id) }, next);
  };
  const pick = (kind: ExtraKind) => {
    const picked = pickedExtra(items, kind, currency);
    setOpen({ extra: picked.open }, picked.items);
  };
  return {
    open,
    editing,
    extra,
    tidy,
    setOpen,
    add,
    pick,
    atLimit,
    patchOpen,
    save,
    remove,
  };
}

/** The chosen people's shares together, and the receipt total so far. */
function useSums(
  items: ItemsDraft,
  evaluation: SplitEvaluation,
  chosenIds: readonly string[],
  currency: string,
) {
  const itemsSum = pricesSum(items, currency);
  // While an item is being typed the receipt cannot be worked out: the last one that could counts.
  const lastPreview = useRef(evaluation.preview);
  if (evaluation.preview !== null) lastPreview.current = evaluation.preview;
  const preview = evaluation.preview ?? lastPreview.current;
  const mine = (preview?.members ?? [])
    .filter((m) => chosenIds.includes(m.member_id))
    .reduce((sum, m) => sum + m.total, 0);
  // While an item is still being typed the receipt has no total yet: the prices so far count.
  return { mine, receiptSum: evaluation.receiptTotal ?? itemsSum };
}

/** The items: a tap gives one to the chosen people; Edit opens its sheet. */
function ItemRows(props: {
  items: ItemsDraft;
  evaluation: SplitEvaluation;
  chosenIds: readonly string[];
  currency: string;
  tones: ReadonlyMap<string, number>;
  openId: string | null;
  desk: ItemsState['desk'];
  scanned: ScannedLines | undefined;
  onEdit: (id: string) => void;
  onToggle: (id: string) => void;
  members: readonly MemberOption[];
  onToggleMember: (lineId: string, memberId: string) => void;
}) {
  const { currency, desk, members, scanned } = props;
  const personOf = (id: string) => ({
    name: members.find((m) => m.id === id)?.name ?? '?',
    tone: props.tones.get(id) ?? 0,
  });
  // On a wide window with few members: every member's toggle on each row.
  const toggles = rowToggles(desk.wide, members);
  // The people can take several lines there, so a found row goes clear of them. A phone's keyboard
  // covers the middle.
  const snap = desk.wide ? snapToMiddle : snapToTop;
  const rows = props.items.lines.map((line) => (
    <Fragment key={line.id}>
      <ItemLine
        line={line}
        price={linePrice(line, currency)}
        note={receiptNote(
          { ...line, rate: props.items.taxGroups?.find((g) => g.code === line.taxCode)?.rate },
          currency,
        )}
        errors={props.evaluation.itemErrors.lines[line.id]}
        flags={scanned?.flagsOf(line)}
        on={hadBy(line, props.chosenIds)}
        disabled={props.chosenIds.length === 0}
        currency={currency}
        personOf={personOf}
        mark={rowMark(line.id, desk.wide ? props.openId : null, desk.hoverId)}
        foundRef={line.id === desk.foundId ? snap : undefined}
        onHover={desk.wide ? (on) => desk.setHoverId(on ? line.id : null) : undefined}
        onEdit={() => props.onEdit(line.id)}
        onToggle={() => props.onToggle(line.id)}
        people={
          toggles
            ? { members, onToggle: (memberId) => props.onToggleMember(line.id, memberId) }
            : undefined
        }
      />
      {scanned?.ghostsAfter(line.id)}
    </Fragment>
  ));
  return (
    <>
      {scanned?.ghostsAfter(null)}
      {rows}
    </>
  );
}

interface Person {
  name: string;
  tone: number;
}

/** The figure on the items' label: what the items add up to, and "of £30.00" to a typed amount. */
function ItemsSum(props: { sum: number; gap: ItemsGap; total: number | null; currency: string }) {
  const c = t.sheets.items;
  return (
    <p className="text-meta items-view__sum">
      <span className={props.gap.kind === 'over' ? 'items-view__over' : undefined}>
        {formatAmount(props.sum, props.currency)}
      </span>
      {props.total === null ? null : (
        <>
          {' '}
          {c.of} {formatAmount(Math.abs(props.total), props.currency)}
        </>
      )}
    </p>
  );
}

/** The chip of someone just chosen sits in the middle of the row, if it can. */
function intoView(chip: HTMLElement | null) {
  const row = chip?.parentElement;
  if (chip == null || row == null) return;
  row.scrollLeft = chip.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2;
}

/**
 * "Choosing items for" and a chip per person that a tap turns on (dark) or off (board ScanManual).
 * The chips and the search under them stay on top while the items scroll.
 */
function People(props: {
  members: readonly MemberOption[];
  tones: ReadonlyMap<string, number>;
  meId: string;
  chosenIds: readonly string[];
  onChoose: (id: string) => void;
  receiptName?: string;
  items: ItemsDraft;
  currency: string;
  search: ItemsState['desk']['search'];
}) {
  const c = t.sheets.items;
  return (
    <>
      <div className="text-meta items-view__choosing">
        <span id="items-view-choosing">
          {props.chosenIds.length === 0 ? c.chooseWho : c.choosing}
        </span>
        {props.receiptName === undefined ? null : (
          <span className="items-view__receipt">{props.receiptName}</span>
        )}
      </div>
      <div className="items-view__stuck">
        <div role="group" aria-labelledby="items-view-choosing" className="items-view__people">
          {props.members.map((m) => (
            <MemberChip
              key={m.id}
              name={m.name}
              tone={props.tones.get(m.id) ?? 0}
              text={m.id === props.meId ? c.you : m.name}
              aria-pressed={props.chosenIds.includes(m.id)}
              ref={props.chosenIds.includes(m.id) ? intoView : undefined}
              onClick={() => props.onChoose(m.id)}
            />
          ))}
        </div>
        <ItemSearch lines={props.items.lines} currency={props.currency} search={props.search} />
      </div>
    </>
  );
}

type LineErrors = SplitEvaluation['itemErrors']['lines'][string];

/**
 * An item: a tap on the row gives it to the chosen people or takes it back; a tap on its name or
 * price opens its sheet (board ScanItemsSheet).
 */
function ItemLine(props: {
  line: ItemLineDraft;
  price: number | null;
  /** The line's tax code and coupon, from the receipt; empty without them. */
  note: string;
  /** Why a scanned line needs a look. */
  flags: ReactNode;
  errors: LineErrors | undefined;
  /** `mixed`: some of the chosen people have it, and a tap gives it to the rest. */
  on: boolean | 'mixed';
  /** No one is chosen. */
  disabled: boolean;
  currency: string;
  personOf: (id: string) => Person;
  mark: 'open' | 'hover' | null;
  /** Brings the item a search found into view. */
  foundRef: ((row: Element | null) => void) | undefined;
  onHover: ((on: boolean) => void) | undefined;
  onToggle: () => void;
  onEdit: () => void;
  people: PeopleToggles | undefined;
}) {
  const { line } = props;
  const c = t.sheets.items;
  const price = props.price === null ? line.price : formatAmount(props.price, props.currency);
  const who =
    line.assignees.length === 0
      ? c.nobody
      : c.shared(
          whoText(
            line.assignees.map((id) => ({
              name: props.personOf(id).name,
              weight: countOf(line, id),
            })),
          ),
        );
  const { nameError, priceError } = lineErrors(line, props.errors, props.currency);
  const error = nameError ?? priceError;
  const errorId = `items-view-error-${line.id}`;
  const noteId = `items-view-note-${line.id}`;
  const flagsId = `items-view-flags-${line.id}`;
  const described = [
    ...(props.note === '' ? [] : [noteId]),
    ...(props.flags === undefined ? [] : [flagsId]),
    ...(error === null ? [] : [errorId]),
  ].join(' ');
  return (
    <li ref={props.foundRef} aria-current={props.mark === 'open' ? 'true' : undefined}>
      <div
        className={`items-view__item${props.mark === null ? '' : props.mark === 'open' ? ' items-view__item--open' : ' row-found'}`}
        onPointerEnter={() => props.onHover?.(true)}
        onPointerLeave={() => props.onHover?.(false)}
      >
        <button
          type="button"
          className="items-view__line"
          aria-pressed={props.on}
          disabled={props.disabled}
          aria-label={c.toggle(isolateRtl(line.name), price, who)}
          aria-describedby={described === '' ? undefined : described}
          onClick={props.onToggle}
        />
        <Tick on={props.on === true} />
        <span className="items-view__name" aria-hidden="true">
          {line.name}
          {(line.quantity ?? 1) > 1 ? (
            <span className="items-view__qty"> ×{line.quantity}</span>
          ) : null}
          <PrintedName name={printedBeside(line)} />
          {props.note === '' ? null : (
            <span id={noteId} className="field__hint items-view__note">
              {props.note}
            </span>
          )}
        </span>
        <ItemWho line={line} personOf={props.personOf} people={props.people} />
        <span className="items-view__price" aria-hidden="true">
          {props.price === null ? line.price : formatPlain(props.price, props.currency)}
        </span>
        {/* The row ticks the item for the chosen people; only Edit opens it. */}
        <button
          type="button"
          className="chip items-view__edit"
          aria-label={c.editName(line.name)}
          onClick={props.onEdit}
        >
          <PencilIcon className="icon" />
          {t.common.edit}
        </button>
        {props.flags === undefined ? null : (
          <span id={flagsId} className="items-view__flags" aria-hidden="true">
            {props.flags}
          </span>
        )}
      </div>
      {error === null ? null : (
        <p id={errorId} className="field__error">
          {error}
        </p>
      )}
    </li>
  );
}

/** A toggle per member on the row. */
interface PeopleToggles {
  members: readonly MemberOption[];
  onToggle: (memberId: string) => void;
}

/** Who has the item: a toggle per member (a wide window with few members), else their marks. */
function ItemWho({
  line,
  personOf,
  people,
}: {
  line: ItemLineDraft;
  personOf: (id: string) => Person;
  people: PeopleToggles | undefined;
}) {
  if (people === undefined) {
    return (
      <span className="items-view__avatars" aria-hidden="true">
        {line.assignees.map((id) => (
          <MemberAvatar key={id} name={personOf(id).name} index={personOf(id).tone} size="stack" />
        ))}
      </span>
    );
  }
  return (
    <span
      role="group"
      aria-label={t.sheets.items.whoHad(line.name)}
      className="items-view__toggles"
    >
      {people.members.map((m) => (
        <button
          key={m.id}
          type="button"
          className="items-view__toggle"
          aria-pressed={line.assignees.includes(m.id)}
          aria-label={m.name}
          title={m.name}
          onClick={() => people.onToggle(m.id)}
        >
          <MemberAvatar name={m.name} index={personOf(m.id).tone} size="toggle" />
        </button>
      ))}
    </span>
  );
}

function priceMessage(error: AmountError, digits: number, currency: string): string {
  return error === 'empty' || error === 'zero' || error === 'invalid' || error === 'negative'
    ? t.expenses.items.errorPrice
    : amountMessage(error, digits, currency);
}

/** A name problem in the sheet; an empty name says nothing while it is being typed. */
function sheetNameError(
  line: ItemLineDraft,
  evaluation: SplitEvaluation,
  currency: string,
): string | null {
  // A new item is not in the split yet, so its name is checked on its own.
  const known = evaluation.itemErrors.lines[line.id];
  const problem = (known ?? itemLineProblems(line, currency)).name;
  return problem === null || problem === 'empty' ? null : itemNameMessage(problem);
}

/** The errors of a line, so the person sees what is left to fix. */
function lineErrors(line: ItemLineDraft, errs: LineErrors | undefined, currency: string) {
  const parsed = parseAmountText(line.price, currency, { allowNegative: true });
  const nameProblem = errs?.name ?? null;
  const nameError = nameProblem === null ? null : itemNameMessage(nameProblem);
  const priceError =
    Boolean(errs?.price) && !parsed.ok ? priceMessage(parsed.error, parsed.digits, currency) : null;
  return { nameError, priceError };
}
