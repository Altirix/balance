import { itemNumbers, itemWithWords, type AmountError, parseAmountText } from '@balance/core';
import { AddRow, Card } from '../../components/Card';
import { lazy, Suspense, useRef, useState, type ReactNode } from 'react';
import type { PresetRecord } from '@balance/core';
import { MAX_RECEIPT_ITEMS } from '@balance/schema';
import { MemberAvatar } from '../../components/MemberAvatar';
import { MemberChip } from '../../components/MemberChip';
import { snapToMiddle, snapToTop } from '../../components/into-view';
import { PageHeader } from '../../components/PageHeader';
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
  namesText,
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
import { loadLazyCopy, t } from '../../i18n';
import { isolateRtl } from '../../i18n/rtl';
import { AddExtra, ExtraRows } from './ItemsExtras';
import type { StoredSource } from '../receipt-pictures/StoredPictures';
import { DeskFrame, type ItemSearchState, useDesk } from '../scan/ScanDesk';
import { useFormDeskState } from '../scan/ScanFormDesk';
import type { ScanDesk } from './scan-step';
import { ItemSearch } from './ItemSearch';
import { ItemSheet, saveOf } from './ItemSheet';
import { WhoHadIt } from './WhoHadIt';
import { amountMessage, itemNameMessage } from '../../components/form/messages';
import '../../styles/chip.css';
import '../../styles/items-view.css';

export type { ItemsOpen };

interface ItemsViewProps {
  items: ItemsDraft;
  /** Everyone who can have an item, in group order. */
  members: readonly MemberOption[];
  tones: ReadonlyMap<string, number>;
  meId: string;
  evaluation: SplitEvaluation;
  /** The amount of the expense, or null while none is typed. */
  total: number | null;
  currency: string;
  /** `open` is the row that stays open after the change. */
  onChange: (items: ItemsDraft, open: ItemsOpen) => void;
  onDone?: () => void;
  /** The cut-out of the receipt where a line was read (a scan's form), for its item sheet. */
  peekOf?: (line: ItemLineDraft) => ReactNode;
  /** Where kept receipt pictures load from, for the places of a saved expense's lines. */
  stored?: Omit<StoredSource, 'pictures'>;
  /** The group's presets, to share one item as a preset splits. */
  presets: readonly PresetRecord[];
  /** A scan's form: on a wide window the receipt shows beside the list (ScanItemsDeskAssign). */
  desk?: ScanDesk | undefined;
  /**
   * In the Items tab of a scan's New expense on a wide window (board DesktopScanForm): the people,
   * items and charges only; the form's frame holds what is open and the open item's column.
   */
  inline?: boolean;
  /** The words that found this receipt in Expenses: it opens at their item. */
  find?: string;
  /** What the screen of a saved receipt has of its own. */
  saved?: SavedReceipt;
}

/** Assign items of a saved receipt (board Scan): a page over the expense, not a step of a form. */
export interface SavedReceipt {
  title: string;
  /** The expense, under its page. */
  backTo: string;
  /** Over the people: what is wrong, or changed elsewhere. */
  notices: ReactNode;
  /** Under the charges, for the chosen people. */
  more: (chosen: readonly MemberOption[]) => ReactNode;
  footer: ReactNode;
}

/**
 * Assign items, over the expense form (board ScanManual) and of a saved receipt (Scan): tap people to
 * choose them or not, tap items to give them to everyone chosen, and type new items in with
 * "+ Add item". The line above Done says what the chosen people have and what is left to add to
 * reach the amount.
 */
export function ItemsView(props: ItemsViewProps) {
  const { items, members, evaluation, total, currency, saved } = props;
  const c = t.sheets.items;
  const { chosen, chosenIds, choose } = useChosen(members, props.meId);
  const frame = useFormDeskState();
  const inline = props.inline === true ? frame : null;
  const row = useOpenRow(items, currency, props.onChange, inline);
  const { editing, tidy, setOpen } = row;
  const openLine =
    editing === null
      ? undefined
      : (editing.draft ?? items.lines.find((l) => l.id === editing.line));
  const openId = openLine?.id ?? null;
  const ownDesk = useDesk(openId, props.desk !== undefined, startOf(items, props.find));
  const desk = inline === null ? ownDesk : inline.desk;
  const pane = props.desk?.pane(items.lines) ?? null;
  const done = () => {
    setOpen(null);
    props.onDone?.();
  };
  const { mine, receiptSum } = useSums(items, evaluation, chosenIds, currency);
  const gap = itemsGap(total, receiptSum);
  const people = (
    <People
      {...props}
      members={members}
      chosenIds={chosenIds}
      onChoose={choose}
      search={desk.search}
    />
  );
  const lists = (
    <>
      <Card
        id="items-view-whose"
        title={c.itemsOf}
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
            onEdit={(id) => setOpen({ line: id })}
            onToggle={(id) => {
              setOpen(null, toggledItem(tidy(items), id, chosenIds, members));
            }}
            onToggleMember={(id, memberId) =>
              props.onChange(toggledItem(tidy(items), id, [memberId], members), row.open)
            }
            members={members}
          />
          <li>
            <AddRow label={c.add} disabled={row.atLimit} onClick={row.add} />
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
    </>
  );
  const openItem =
    openLine === undefined || editing === null ? null : (
      <OpenItem
        {...props}
        line={openLine}
        desk={desk}
        scanDesk={props.desk}
        onOpen={(id, from) => setOpen(id === null ? null : { line: id }, from)}
        onPatch={row.patchOpen}
        onSave={row.save}
        onDelete={() => row.remove(openLine.id)}
      />
    );

  if (inline !== null) {
    return (
      <div className="items-view items-view--inline">
        {people}
        {lists}
        {openItem}
      </div>
    );
  }

  return (
    <section aria-labelledby="screen-title" className="items-view">
      <ItemsHeader count={items.lines.length} saved={saved} onBack={done} />
      {saved?.notices}
      <DeskFrame
        desk={desk}
        openId={openId}
        pane={pane === null ? null : { ...pane, onLine: (id: string) => setOpen({ line: id }) }}
        head={people}
      >
        {lists}
        {saved?.more(chosen)}
        {saved?.footer ?? (
          <ItemsFooter
            whose={whoseItems(chosen, props.meId)}
            mine={mine}
            gap={gap}
            currency={currency}
            onDone={done}
          />
        )}
      </DeskFrame>
      {openItem}
    </section>
  );
}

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

function whoseItems(chosen: readonly MemberOption[], meId: string): string {
  const c = t.sheets.items;
  const [first] = chosen;
  if (first === undefined) return c.noOnes;
  if (chosen.length > 1) return c.several(chosen.length);
  return first.id === meId ? c.yours : c.theirs(first.name);
}

/** The search as it opens: at the item that `find` found this receipt by. */
function startOf(items: ItemsDraft, find = ''): ItemSearchState {
  const names = items.lines.map(namesText);
  return { typed: find, at: 0, foundId: items.lines[itemWithWords(names, find)]?.id ?? null };
}

function ItemsHeader(props: {
  count: number;
  saved: SavedReceipt | undefined;
  onBack: () => void;
}) {
  const c = t.sheets.items;
  return (
    <PageHeader
      title={c.title}
      {...(props.saved === undefined
        ? { backLabel: t.common.back, onBack: props.onBack }
        : { backLabel: t.receipt.assign.back, backTo: props.saved.backTo })}
      action={<span className="text-meta items-view__count">{c.count(props.count)}</span>}
    />
  );
}

/** The line above Done: what the chosen people have, and what is left to add or over. */
function ItemsFooter(props: {
  whose: string;
  mine: number;
  gap: ItemsGap;
  currency: string;
  onDone: () => void;
}) {
  const c = t.sheets.items;
  return (
    <div className="form-actions">
      <p role="status" aria-label={c.summary} className="text-meta form-actions__summary">
        {props.whose} <strong>{formatAmount(props.mine, props.currency)}</strong>
        <GapText gap={props.gap} currency={props.currency} />
      </p>
      <button
        type="button"
        className="button button--block"
        disabled={props.gap.kind === 'over'}
        onClick={props.onDone}
      >
        {c.done}
      </button>
    </div>
  );
}

/**
 * The open item: a sheet on a phone, or the column beside the list on a wide window, where its
 * places switch with ‹ › and the receipt pane shows the one chosen (ScanItemsDeskAssign).
 */
function OpenItem(
  props: Omit<ItemsViewProps, 'desk'> & {
    line: ItemLineDraft;
    desk: ReturnType<typeof useDesk>;
    scanDesk: ScanDesk | undefined;
    onOpen: (id: string | null, from?: ItemsDraft) => void;
    onPatch: (patch: Partial<ItemLineDraft>) => void;
    onSave: (() => void) | null | undefined;
    onDelete: () => void;
  },
) {
  const { line, currency, items, desk } = props;
  const places =
    props.scanDesk === undefined || desk.places === undefined
      ? undefined
      : props.scanDesk.places(line, items, (next, id) => props.onOpen(id, next), desk.places);
  const saved =
    props.peekOf === undefined ? storedPlaces(props.items, props.stored, line) : undefined;
  return (
    <ItemSheet
      line={line}
      onSave={props.onSave}
      nameError={sheetNameError(line, props.evaluation, currency)}
      currency={currency}
      taxGroups={items.taxGroups ?? []}
      peek={places === undefined ? props.peekOf?.(line) : undefined}
      places={places ?? saved}
      panelTarget={desk.desk?.panel}
      who={
        <WhoHadIt
          id="item-who-title"
          line={line}
          quantity={itemNumbers(line, currency).quantity}
          members={props.members}
          tones={props.tones}
          presets={props.presets}
          onPatch={props.onPatch}
          chips={desk.desk !== undefined}
        />
      }
      onPatch={props.onPatch}
      onDelete={props.onDelete}
      onClose={() => props.onOpen(null)}
    />
  );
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

/** The places of a saved line read the pictures copy, which loads with the lazy screens. */
const StoredPlaces = lazy(() =>
  loadLazyCopy()
    .then(() => import('../receipt-pictures/StoredPictures'))
    .then((m) => ({ default: m.StoredPlaces })),
);

/** The kept places of a saved line, when the expense kept receipt pictures. */
function storedPlaces(
  items: ItemsDraft,
  stored: ItemsViewProps['stored'],
  line: ItemLineDraft,
): ReactNode {
  const pictures = items.receiptPictures;
  if (stored === undefined || pictures === undefined) return undefined;
  return (
    <Suspense fallback={null}>
      <StoredPlaces source={{ ...stored, pictures }} line={line} />
    </Suspense>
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
  shared: { open: ItemsOpen; setOpen: (open: ItemsOpen) => void } | null,
) {
  const [own, setOwn] = useState<ItemsOpen>(null);
  const open = shared === null ? own : shared.open;
  const setOpenState = shared === null ? setOwn : shared.setOpen;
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
  desk: ReturnType<typeof useDesk>;
  onEdit: (id: string) => void;
  onToggle: (id: string) => void;
  members: readonly MemberOption[];
  onToggleMember: (lineId: string, memberId: string) => void;
}) {
  const { currency, desk, members } = props;
  const personOf = (id: string) => ({
    name: members.find((m) => m.id === id)?.name ?? '?',
    tone: props.tones.get(id) ?? 0,
  });
  // On a wide window with few members: every member's toggle on each row.
  const toggles = rowToggles(desk.wide, members);
  // The people can take several lines there, so a found row goes clear of them. A phone's keyboard
  // covers the middle.
  const snap = desk.wide ? snapToMiddle : snapToTop;
  return props.items.lines.map((line) => (
    <ItemLine
      key={line.id}
      line={line}
      price={linePrice(line, currency)}
      note={receiptNote(
        { ...line, rate: props.items.taxGroups?.find((g) => g.code === line.taxCode)?.rate },
        currency,
      )}
      errors={props.evaluation.itemErrors.lines[line.id]}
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
  ));
}

/** "Ana, Ben", or "Ana 2 of 3, Ben 1 of 3" when they had different counts. */
function sharersOf(line: ItemLineDraft, personOf: (id: string) => Person): string {
  const counts = line.assignees.map((id) => countOf(line, id));
  const all = counts.reduce((sum, n) => sum + n, 0);
  const even = counts.every((n) => n === counts[0]);
  return line.assignees
    .map((id) => personOf(id).name)
    .map((name, i) => (even ? name : t.receipt.detail.memberWeight(name, counts[i] ?? 0, all)))
    .join(', ');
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
  saved?: SavedReceipt;
  items: ItemsDraft;
  currency: string;
  search: ReturnType<typeof useDesk>['search'];
}) {
  const c = t.sheets.items;
  return (
    <>
      <div className="text-meta items-view__choosing">
        <span id="items-view-choosing">
          {props.chosenIds.length === 0 ? c.chooseWho : c.choosing}
        </span>
        {props.saved === undefined ? null : (
          <span className="items-view__receipt">{props.saved.title}</span>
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

/** " · left to add €18.70" or " · over by €8.40", in red; nothing when the items match. */
function GapText({ gap, currency }: { gap: ItemsGap; currency: string }) {
  const c = t.sheets.items;
  if (gap.kind === 'even') return null;
  return (
    <>
      {' · '}
      {gap.kind === 'left' ? c.leftLabel : c.overLabel}{' '}
      <span className="items-view__gap">{formatAmount(gap.gap, currency)}</span>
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
  people: { members: readonly MemberOption[]; onToggle: (memberId: string) => void } | undefined;
}) {
  const { line } = props;
  const c = t.sheets.items;
  const price = props.price === null ? line.price : formatAmount(props.price, props.currency);
  const who = line.assignees.length === 0 ? c.nobody : c.shared(sharersOf(line, props.personOf));
  const { nameError, priceError } = lineErrors(line, props.errors, props.currency);
  const error = nameError ?? priceError;
  const errorId = `items-view-error-${line.id}`;
  const noteId = `items-view-note-${line.id}`;
  const described = [props.note === '' ? '' : noteId, error === null ? '' : errorId]
    .join(' ')
    .trim();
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
        {props.people === undefined ? (
          <span className="items-view__avatars" aria-hidden="true">
            {line.assignees.map((id) => (
              <MemberAvatar
                key={id}
                name={props.personOf(id).name}
                index={props.personOf(id).tone}
                size="stack"
              />
            ))}
          </span>
        ) : (
          <span role="group" aria-label={c.whoHad(line.name)} className="items-view__toggles">
            {props.people.members.map((m) => (
              <button
                key={m.id}
                type="button"
                className="items-view__toggle"
                aria-pressed={line.assignees.includes(m.id)}
                aria-label={m.name}
                title={m.name}
                onClick={() => props.people?.onToggle(m.id)}
              >
                <MemberAvatar name={m.name} index={props.personOf(m.id).tone} size="toggle" />
              </button>
            ))}
          </span>
        )}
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
      </div>
      {error === null ? null : (
        <p id={errorId} className="field__error">
          {error}
        </p>
      )}
    </li>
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
