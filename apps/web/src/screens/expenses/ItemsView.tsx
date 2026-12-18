import { AddRow, Card } from '../../components/Card';
import { lazy, Suspense, useRef, useState, type ReactNode } from 'react';
import type { PresetRecord } from '@balance/core';
import { MAX_RECEIPT_ITEMS } from '@balance/schema';
import { MemberAvatar } from '../../components/MemberAvatar';
import { MemberChip } from '../../components/MemberChip';
import { PageHeader } from '../../components/PageHeader';
import { CheckIcon, PencilIcon } from '../../components/icons';
import { amountToInputText, formatAmount } from '../../features/expenses/format';
import {
  addFee,
  addTaxGroup,
  dropEmptyGroups,
  extraAmount,
  feeAmounts,
  taxLines,
} from '../../features/expenses/item-extras';
import { itemNumbers } from '../../features/expenses/item-numbers';
import { toggleAssignee } from '../../features/expenses/item-people';
import { itemsGap, type ItemsGap } from '../../features/expenses/items-card';
import { useWide } from '../../features/layout/wide';
import type { MemberOption } from '../../features/expenses/members';
import { parseAmountText, type AmountError } from '../../features/expenses/money-input';
import {
  itemLineProblems,
  lineAfterDelete,
  newItemLine,
  type ItemLineDraft,
  type ItemsDraft,
  type SplitEvaluation,
} from '../../features/expenses/split-draft';
import { loadLazyCopy, t } from '../../i18n';
import {
  ALL_TAX,
  AddExtra,
  ExtraRows,
  feeKey,
  taxKey,
  type ExtraKey,
  type ExtraKind,
} from './ItemsExtras';
import type { StoredSource } from '../receipt-pictures/StoredPictures';
import { DeskFrame, useDesk } from '../scan/ScanDesk';
import { useFormDeskState, type FormDeskState } from '../scan/ScanFormDesk';
import type { ScanDesk } from './scan-step';
import { ItemSheet, saveOf } from './ItemSheet';
import { WhoHadIt } from './WhoHadIt';
import { amountMessage, itemNameMessage } from './messages';
import '../../styles/items-view.css';

/**
 * What is open: an item in its sheet, or a tax, tip, charge or discount row. A new item from
 * "Add item" is held here as `draft` and joins the list only once saved.
 */
export type ItemsOpen = { line: string; draft?: ItemLineDraft } | { extra: ExtraKey } | null;
type Open = ItemsOpen;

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
  onChange: (items: ItemsDraft) => void;
  onDone: () => void;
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
   * items and charges only. The form's frame holds what is open, for the receipt beside it, and
   * gives the column the open item shows in.
   */
  inline?: boolean;
}

/**
 * Assign items over the expense form (board ScanManual): choose a person, tap items to give them
 * to that person, and type new items in with "+ Add item". The header counts the items; the line
 * above Done says what the chosen person has and what is left to add to reach the amount.
 * The form keeps the items when Back or Done returns to it.
 */
export default function ItemsView(props: ItemsViewProps) {
  const { items, members, evaluation, total, currency } = props;
  const c = t.sheets.items;
  const [chosenId, setChosenId] = useState(
    () => members.find((m) => m.id === props.meId)?.id ?? members[0]?.id ?? '',
  );
  const inline = inlineOf(props.inline, useFormDeskState());
  const { editing, extra, tidy, setOpen, setOpenState, add, pick, atLimit, patchOpen, save } =
    useOpenRow(items, currency, props.onChange, inline);
  const chosen = chosenId === props.meId ? undefined : members.find((m) => m.id === chosenId);
  const nameOf = (id: string) => members.find((m) => m.id === id)?.name ?? '?';
  const setLines = (lines: ItemLineDraft[]) => props.onChange({ ...items, lines });
  const openLine =
    editing === null
      ? undefined
      : (editing.draft ?? items.lines.find((l) => l.id === editing.line));
  const desk = deskOf(inline, useDesk(openLine?.id ?? null, props.desk !== undefined));
  const wide = useWide();
  const pane = props.desk?.pane(items.lines) ?? null;
  const done = () => {
    setOpen(null);
    props.onDone();
  };

  const { mine, receiptSum } = useSums(items, evaluation, chosenId, currency);
  const gap = itemsGap(total, receiptSum);
  const whose = chosen === undefined ? c.yours : c.theirs(chosen.name);

  const deskPane =
    pane === null ? null : { ...pane, onLine: (id: string) => setOpen({ line: id }) };
  const people = <People {...props} members={members} chosenId={chosenId} onChoose={setChosenId} />;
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
            chosenId={chosenId}
            currency={currency}
            nameOf={nameOf}
            tones={props.tones}
            openId={openLine?.id ?? null}
            desk={desk.desk}
            onEdit={(id) => setOpen({ line: id })}
            onToggle={(id) => {
              setOpenState(null);
              props.onChange(toggled(tidy(items), id, chosenId, members));
            }}
            people={rowPeople(desk.desk !== undefined, members, (id, memberId) =>
              props.onChange(toggled(tidy(items), id, memberId, members)),
            )}
          />
          <li>
            <AddRow label={c.add} disabled={atLimit} onClick={add} />
          </li>
        </ul>
      </Card>
      <ChargesCard
        {...props}
        open={extra}
        onOpen={(key, from) => setOpen(key === null ? null : { extra: key }, from)}
        onPick={pick}
        onMenu={() => setOpen(null)}
      />
      {atLimit ? (
        <p className="field__hint" role="status">
          {t.expenses.items.limitReached(MAX_RECEIPT_ITEMS)}
        </p>
      ) : null}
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
        onPatch={patchOpen}
        onSave={save}
        onDelete={() => {
          // On a wide window the next item opens, so deleting a run needs no trip back to it.
          const next = wide ? lineAfterDelete(items.lines, openLine.id) : null;
          setOpenState(next === null ? null : { line: next });
          setLines(items.lines.filter((l) => l.id !== openLine.id));
        }}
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
      <PageHeader
        title={c.title}
        backLabel={t.common.back}
        onBack={done}
        action={<span className="items-view__count">{c.count(items.lines.length)}</span>}
      />
      <DeskFrame desk={desk} openId={openLine?.id ?? null} pane={deskPane} head={people}>
        {lists}
        <ItemsFooter whose={whose} mine={mine} gap={gap} currency={currency} onDone={done} />
      </DeskFrame>
      {openItem}
    </section>
  );
}

/** The line above Done: what the chosen person has, and what is left to add or over. */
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
      <p role="status" aria-label={c.summary} className="form-actions__summary">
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

/** The frame's desk when the items are given out in the form, else the view's own. */
function deskOf(inline: FormDeskState | null, own: ReturnType<typeof useDesk>) {
  return inline === null ? own : inline.desk;
}

/** The form's frame, when the items are given out in it (`inline`) and it has one. */
function inlineOf(inline: boolean | undefined, frame: FormDeskState | null): FormDeskState | null {
  return inline === true ? frame : null;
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
  props: ItemsViewProps & {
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
  onChange: (items: ItemsDraft) => void,
  shared: { open: Open; setOpen: (open: Open) => void } | null,
) {
  const [own, setOwn] = useState<Open>(null);
  const open = shared === null ? own : shared.open;
  const setOpenState = shared === null ? setOwn : shared.setOpen;
  const editing = open !== null && 'line' in open ? open : null;
  const extra = open !== null && 'extra' in open ? open.extra : null;
  /** `next` is what opens now: a tax line about to open keeps its group. */
  const tidy = (from: ItemsDraft, next: Open = null): ItemsDraft => {
    const keep = next !== null && 'extra' in next ? next.extra : null;
    return withoutEmptyExtras(from, currency, keep);
  };
  const setOpen = (next: Open, from: ItemsDraft = items) => {
    onChange(tidy(from, next));
    setOpenState(next);
  };
  const atLimit = items.lines.length >= MAX_RECEIPT_ITEMS;
  /** A change to the open item: held on a new one until it is saved, else on its line at once. */
  const patchOpen = (patch: Partial<ItemLineDraft>) => {
    if (editing === null) return;
    const draft = editing.draft;
    if (draft !== undefined) return setOpenState({ line: draft.id, draft: { ...draft, ...patch } });
    const lines = items.lines.map((l) => (l.id === editing.line ? { ...l, ...patch } : l));
    onChange({ ...items, lines });
  };
  const save = saveOf(editing?.draft, currency, () => {
    if (editing?.draft === undefined) return;
    setOpenState(null);
    onChange({ ...items, lines: [...items.lines, editing.draft] });
  });
  const add = () => {
    if (atLimit) return;
    const line = newItemLine();
    onChange(tidy(items));
    setOpenState({ line: line.id, draft: line });
  };
  const pick = (kind: ExtraKind) => {
    if (kind === 'service') {
      const made = addFee(items, currency);
      return setOpen({ extra: feeKey(made.id) }, made.items);
    }
    if (kind !== 'tax') return setOpen({ extra: kind });
    if (taxLines(items, currency).length === 0) return setOpen({ extra: ALL_TAX });
    const made = addTaxGroup(items);
    setOpen({ extra: taxKey(made.code) }, made.items);
  };
  return { editing, extra, tidy, setOpen, setOpenState, add, pick, atLimit, patchOpen, save };
}

/** The chosen person's share, and the receipt total so far. */
function useSums(
  items: ItemsDraft,
  evaluation: SplitEvaluation,
  chosenId: string,
  currency: string,
) {
  const itemsSum = items.lines.reduce((sum, l) => sum + (priceOf(l, currency) ?? 0), 0);
  // While an item is being typed the receipt cannot be worked out: the last one that could counts.
  const lastPreview = useRef(evaluation.preview);
  if (evaluation.preview !== null) lastPreview.current = evaluation.preview;
  const preview = evaluation.preview ?? lastPreview.current;
  const mine = preview?.members.find((m) => m.member_id === chosenId)?.total ?? 0;
  // While an item is still being typed the receipt has no total yet: the prices so far count.
  return { mine, receiptSum: evaluation.receiptTotal ?? itemsSum };
}

/** The items: a tap gives one to the chosen person; its name or price opens its sheet. */
function ItemRows(props: {
  items: ItemsDraft;
  evaluation: SplitEvaluation;
  chosenId: string;
  currency: string;
  nameOf: (id: string) => string;
  tones: ReadonlyMap<string, number>;
  /** On a wide window: the item open beside the list, and the one under the pointer. */
  openId: string | null;
  desk: { hoverId: string | null; onHover: (id: string | null) => void } | undefined;
  onEdit: (id: string) => void;
  onToggle: (id: string) => void;
  /** On a wide window: every member's initials on each row, one tap gives or takes the item. */
  people: RowPeople | undefined;
}) {
  const { currency, desk, people } = props;
  return props.items.lines.map((line) => (
    <ItemLine
      key={line.id}
      line={line}
      price={priceOf(line, currency)}
      errors={props.evaluation.itemErrors.lines[line.id]}
      on={line.assignees.includes(props.chosenId)}
      currency={currency}
      nameOf={props.nameOf}
      tones={props.tones}
      mark={desk === undefined ? null : markOf(line.id, props.openId, desk.hoverId)}
      onHover={desk === undefined ? undefined : (on) => desk.onHover(on ? line.id : null)}
      onEdit={() => props.onEdit(line.id)}
      onToggle={() => props.onToggle(line.id)}
      people={
        people === undefined
          ? undefined
          : { members: people.members, onToggle: (memberId) => people.onToggle(line.id, memberId) }
      }
    />
  ));
}

/**
 * Past this many members the row toggles, beside the tick and Edit, would squeeze the item's name
 * to a few letters: rows show avatars.
 */
const ROW_PEOPLE = 4;

/** The row toggles on a wide window, with few enough members to fit beside the name. */
function rowPeople(
  wide: boolean,
  members: readonly MemberOption[],
  onToggle: RowPeople['onToggle'],
): RowPeople | undefined {
  return wide && members.length <= ROW_PEOPLE ? { members, onToggle } : undefined;
}

interface RowPeople {
  members: readonly MemberOption[];
  onToggle: (lineId: string, memberId: string) => void;
}

/** How a row shows on a wide window: open beside the list, or under the pointer. */
function markOf(id: string, openId: string | null, hoverId: string | null) {
  if (id === openId) return 'open';
  return id === hoverId ? 'hover' : null;
}

const ITEM_CLASS = {
  open: 'items-view__item items-view__item--open',
  hover: 'items-view__item items-view__item--hover',
} as const;

function priceOf(line: ItemLineDraft, currency: string): number | null {
  const parsed = parseAmountText(line.price, currency, { allowNegative: true });
  return parsed.ok ? parsed.amount : null;
}

/** Extras with no amount go, and so do tax lines with no tax. */
function withoutEmptyExtras(
  items: ItemsDraft,
  currency: string,
  keep: ExtraKey | null,
): ItemsDraft {
  const keepCode = keep?.startsWith('tax:') === true ? keep.slice('tax:'.length) : null;
  let next = dropEmptyGroups(items, currency, keepCode);
  for (const field of ['tip', 'discount'] as const) {
    if (next[field] !== '' && extraAmount(next, field, currency) === 0) {
      next = { ...next, [field]: '' };
    }
  }
  const counted = new Set(feeAmounts(next, currency).map(({ fee }) => fee.id));
  const fees = (next.fees ?? []).filter((fee) => counted.has(fee.id) || feeKey(fee.id) === keep);
  return fees.length === (next.fees ?? []).length ? next : { ...next, fees };
}

/** The figure on the items' label: what the items add up to, and "of £30.00" to a typed amount. */
function ItemsSum(props: { sum: number; gap: ItemsGap; total: number | null; currency: string }) {
  const c = t.sheets.items;
  return (
    <p className="items-view__sum">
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

/** "Choosing items for" and a chip per person; the chosen one is dark (board ScanManual). */
function People(props: {
  members: readonly MemberOption[];
  tones: ReadonlyMap<string, number>;
  meId: string;
  chosenId: string;
  onChoose: (id: string) => void;
}) {
  const c = t.sheets.items;
  return (
    <>
      <p id="items-view-choosing" className="items-view__choosing">
        {c.choosing}
      </p>
      <div role="group" aria-labelledby="items-view-choosing" className="items-view__people">
        {props.members.map((m) => (
          <MemberChip
            key={m.id}
            name={m.name}
            tone={props.tones.get(m.id) ?? 0}
            text={m.id === props.meId ? c.you : m.name}
            aria-pressed={m.id === props.chosenId}
            onClick={() => props.onChoose(m.id)}
          />
        ))}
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
 * An item: a tap on the row gives it to the chosen person or takes it back; a tap on its name or
 * price opens its sheet (board ScanItemsSheet).
 */
function ItemLine(props: {
  line: ItemLineDraft;
  price: number | null;
  errors: LineErrors | undefined;
  on: boolean;
  currency: string;
  nameOf: (id: string) => string;
  tones: ReadonlyMap<string, number>;
  mark: 'open' | 'hover' | null;
  onHover: ((on: boolean) => void) | undefined;
  onToggle: () => void;
  onEdit: () => void;
  people: { members: readonly MemberOption[]; onToggle: (memberId: string) => void } | undefined;
}) {
  const { line } = props;
  const c = t.sheets.items;
  const price = props.price === null ? line.price : formatAmount(props.price, props.currency);
  const who =
    line.assignees.length === 0 ? c.nobody : c.shared(line.assignees.map(props.nameOf).join(', '));
  const { nameError, priceError } = lineErrors(line, props.errors, props.currency);
  const error = nameError ?? priceError;
  const errorId = `items-view-error-${line.id}`;
  return (
    <li aria-current={props.mark === 'open' ? 'true' : undefined}>
      <div
        className={props.mark === null ? 'items-view__item' : ITEM_CLASS[props.mark]}
        onPointerEnter={() => props.onHover?.(true)}
        onPointerLeave={() => props.onHover?.(false)}
      >
        <button
          type="button"
          className="items-view__line"
          aria-pressed={props.on}
          aria-label={c.toggle(line.name, price, who)}
          aria-describedby={error === null ? undefined : errorId}
          onClick={props.onToggle}
        />
        <span className="items-view__check" aria-hidden="true">
          {props.on ? <CheckIcon className="icon" /> : null}
        </span>
        <span className="items-view__name" aria-hidden="true">
          {line.name}
          {(line.quantity ?? 1) > 1 ? (
            <span className="items-view__qty"> ×{line.quantity}</span>
          ) : null}
        </span>
        {props.people === undefined ? (
          <span className="items-view__avatars" aria-hidden="true">
            {line.assignees.map((id) => (
              <MemberAvatar key={id} name={props.nameOf(id)} index={props.tones.get(id) ?? 0} />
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
                <MemberAvatar name={m.name} index={props.tones.get(m.id) ?? 0} />
              </button>
            ))}
          </span>
        )}
        <span className="items-view__price" aria-hidden="true">
          {props.price === null
            ? line.price
            : `${props.price < 0 ? '−' : ''}${amountToInputText(props.price, props.currency)}`}
        </span>
        {/* The row ticks the item for the chosen person; only Edit opens it. */}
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

/** The items with this one given to the chosen person, or taken back from them. */
function toggled(
  items: ItemsDraft,
  id: string,
  chosenId: string,
  members: readonly MemberOption[],
): ItemsDraft {
  const order = members.map((m) => m.id);
  return {
    ...items,
    lines: items.lines.map((l) =>
      l.id === id ? { ...l, ...toggleAssignee(l, chosenId, order) } : l,
    ),
  };
}
