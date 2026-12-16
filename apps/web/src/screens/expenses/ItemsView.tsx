import { useEffect, useRef, useState } from 'react';
import { MAX_RECEIPT_ITEMS } from '@balance/schema';
import { MemberAvatar } from '../../components/MemberAvatar';
import { PageHeader } from '../../components/PageHeader';
import { CheckIcon, PlusIcon, TrashIcon } from '../../components/icons';
import { currencySymbol } from '../../features/currency/format';
import { amountToInputText, formatAmount } from '../../features/expenses/format';
import {
  addTaxGroup,
  dropEmptyGroups,
  extraAmount,
  taxLines,
} from '../../features/expenses/item-extras';
import { itemsGap, type ItemsGap } from '../../features/expenses/items-card';
import type { MemberOption } from '../../features/expenses/members';
import { parseAmountText, type AmountError } from '../../features/expenses/money-input';
import {
  newItemLine,
  type ItemLineDraft,
  type ItemsDraft,
  type SplitEvaluation,
} from '../../features/expenses/split-draft';
import { t } from '../../i18n';
import { ALL_TAX, AddExtra, ExtraRows, taxKey, type ExtraKey, type ExtraKind } from './ItemsExtras';
import { amountMessage, itemNameMessage } from './messages';
import '../../styles/items-view.css';

/** What is open: an item being typed or changed, or a tax, tip, charge or discount row. */
type Open = { line: string; isNew: boolean; focus?: EditFocus } | { extra: ExtraKey } | null;

type EditFocus = 'name' | 'price';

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
  const { editing, extra, tidy, setOpen, setOpenState, add, pick, atLimit } = useOpenRow(
    items,
    currency,
    props.onChange,
  );
  const chosen = members.find((m) => m.id === chosenId);
  const isMe = chosenId === props.meId;
  const nameOf = (id: string) => members.find((m) => m.id === id)?.name ?? '?';
  const setLines = (lines: ItemLineDraft[]) => props.onChange({ ...items, lines });
  const patchLine = (id: string, patch: Partial<ItemLineDraft>) =>
    setLines(items.lines.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  const done = () => {
    setOpen(null);
    props.onDone();
  };

  const { mine, receiptSum } = useSums(items, evaluation, chosenId, currency);
  const gap = itemsGap(total, receiptSum);
  const whose = isMe || chosen === undefined ? c.yours : c.theirs(chosen.name);

  return (
    <section aria-labelledby="screen-title" className="items-view">
      <PageHeader
        title={c.title}
        backLabel={t.expenses.common.back}
        onBack={done}
        action={<span className="items-view__count">{c.count(items.lines.length)}</span>}
      />
      <People
        members={members}
        tones={props.tones}
        meId={props.meId}
        chosenId={chosenId}
        onChoose={setChosenId}
      />
      <WhoseHead
        whose={whose}
        sum={receiptSum}
        over={gap.kind === 'over'}
        total={total}
        currency={currency}
      />
      <ul aria-labelledby="items-view-whose" className="items-view__lines">
        <ItemRows
          items={items}
          editing={editing}
          evaluation={evaluation}
          chosenId={chosenId}
          currency={currency}
          nameOf={nameOf}
          tones={props.tones}
          onPatch={patchLine}
          onEdit={(id, focus) => setOpen({ line: id, isNew: false, focus })}
          onRemove={(id) => {
            setOpenState(null);
            setLines(items.lines.filter((l) => l.id !== id));
          }}
          onToggle={(id) => {
            const tidied = tidy(items);
            setOpenState(null);
            const order = members.map((m) => m.id);
            props.onChange({
              ...tidied,
              lines: tidied.lines.map((l) =>
                l.id === id ? { ...l, ...toggleAssignee(l, chosenId, order) } : l,
              ),
            });
          }}
        />
        <ExtraRows
          items={items}
          currency={currency}
          members={members}
          meId={props.meId}
          tones={props.tones}
          open={extra}
          onOpen={(key, from) => setOpen(key === null ? null : { extra: key }, from)}
          onChange={props.onChange}
        />
      </ul>
      {editing?.isNew === true ? <p className="items-view__hint">{c.hint}</p> : null}
      <div className="items-view__adds">
        <button type="button" className="items-view__add" disabled={atLimit} onClick={add}>
          <PlusIcon className="icon" />
          {c.add}
        </button>
        <AddExtra items={items} currency={currency} onPick={pick} onMenu={() => setOpen(null)} />
      </div>
      {atLimit ? (
        <p className="field__hint" role="status">
          {t.expenses.items.limitReached(MAX_RECEIPT_ITEMS)}
        </p>
      ) : null}
      <div className="form-actions">
        <p role="status" aria-label={c.summary} className="form-actions__summary">
          {whose} <strong>{formatAmount(mine, currency)}</strong>
          <GapText gap={gap} currency={currency} />
        </p>
        <button
          type="button"
          className="button button--block"
          disabled={gap.kind === 'over'}
          onClick={done}
        >
          {c.done}
        </button>
      </div>
    </section>
  );
}

/**
 * What is open: a new item ("+ Add item"), an item being changed, or an extra; one at a time.
 * Closing it drops an empty new item and extras left with no amount.
 */
function useOpenRow(items: ItemsDraft, currency: string, onChange: (items: ItemsDraft) => void) {
  const [open, setOpenState] = useState<Open>(null);
  const editing = open !== null && 'line' in open ? open : null;
  const extra = open !== null && 'extra' in open ? open.extra : null;
  /** `next` is what opens now: a tax line about to open keeps its group. */
  const tidy = (from: ItemsDraft, next: Open = null): ItemsDraft => {
    const lines = withoutBlank(from.lines, editing?.isNew === true ? editing.line : null);
    const keep = next !== null && 'extra' in next ? next.extra : null;
    return withoutEmptyExtras({ ...from, lines }, currency, keep);
  };
  const setOpen = (next: Open, from: ItemsDraft = items) => {
    onChange(tidy(from, next));
    setOpenState(next);
  };
  const atLimit = items.lines.length >= MAX_RECEIPT_ITEMS;
  const add = () => {
    if (atLimit) return;
    const line = newItemLine();
    const tidied = tidy(items);
    onChange({ ...tidied, lines: [...tidied.lines, line] });
    setOpenState({ line: line.id, isNew: true });
  };
  const pick = (kind: ExtraKind) => {
    if (kind !== 'tax') return setOpen({ extra: kind });
    if (taxLines(items, currency).length === 0) return setOpen({ extra: ALL_TAX });
    const made = addTaxGroup(items);
    setOpen({ extra: taxKey(made.code) }, made.items);
  };
  return { editing, extra, tidy, setOpen, setOpenState, add, pick, atLimit };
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

/** The items: each one closed, or open to type in or change. */
function ItemRows(props: {
  items: ItemsDraft;
  editing: { line: string; isNew: boolean; focus?: EditFocus } | null;
  evaluation: SplitEvaluation;
  chosenId: string;
  currency: string;
  nameOf: (id: string) => string;
  tones: ReadonlyMap<string, number>;
  onPatch: (id: string, patch: Partial<ItemLineDraft>) => void;
  onEdit: (id: string, focus: EditFocus) => void;
  onRemove: (id: string) => void;
  onToggle: (id: string) => void;
}) {
  const { editing, currency } = props;
  const errorsOf = (id: string) => props.evaluation.itemErrors.lines[id];
  return props.items.lines.map((line) =>
    line.id === editing?.line ? (
      <TypingLine
        key={line.id}
        line={line}
        errors={errorsOf(line.id)}
        currency={currency}
        focus={editing.isNew ? 'name' : (editing.focus ?? 'name')}
        onPatch={(patch) => props.onPatch(line.id, patch)}
        onRemove={editing.isNew ? undefined : () => props.onRemove(line.id)}
      />
    ) : (
      <ItemLine
        key={line.id}
        line={line}
        price={priceOf(line, currency)}
        errors={errorsOf(line.id)}
        on={line.assignees.includes(props.chosenId)}
        currency={currency}
        nameOf={props.nameOf}
        tones={props.tones}
        onEdit={(focus) => props.onEdit(line.id, focus)}
        onToggle={() => props.onToggle(line.id)}
      />
    ),
  );
}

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
  for (const field of ['tip', 'service', 'discount'] as const) {
    const text = next[field] ?? '';
    if (text !== '' && extraAmount(next, field, currency) === 0) next = { ...next, [field]: '' };
  }
  return next;
}

/** "Your items" and "Items €19.30 of €38.00"; the items total is red when over (board ScanManualEdit). */
function WhoseHead(props: {
  whose: string;
  sum: number;
  over: boolean;
  total: number | null;
  currency: string;
}) {
  const c = t.sheets.items;
  return (
    <div className="items-view__head">
      <h2 id="items-view-whose" className="items-view__whose">
        {props.whose}
      </h2>
      <p className="items-view__sum">
        {c.itemsOf}{' '}
        <strong className={props.over ? 'items-view__over' : undefined}>
          {formatAmount(props.sum, props.currency)}
        </strong>
        {props.total === null ? null : (
          <>
            {' '}
            {c.of} {formatAmount(Math.abs(props.total), props.currency)}
          </>
        )}
      </p>
    </div>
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
          <button
            key={m.id}
            type="button"
            className="items-view__person"
            aria-pressed={m.id === props.chosenId}
            onClick={() => props.onChoose(m.id)}
          >
            <MemberAvatar name={m.name} index={props.tones.get(m.id) ?? 0} />
            {m.id === props.meId ? c.you : m.name}
          </button>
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

/**
 * Give a line to a member or take it back. Weights of a saved receipt stay with their members; a
 * member who leaves the line loses theirs. Assignees stay in group order.
 */
function toggleAssignee(
  line: ItemLineDraft,
  memberId: string,
  order: readonly string[],
): Partial<ItemLineDraft> {
  const has = line.assignees.includes(memberId);
  const weights = { ...line.weights };
  if (has) delete weights[memberId];
  return {
    assignees: has
      ? line.assignees.filter((a) => a !== memberId)
      : order.filter((id) => id === memberId || line.assignees.includes(id)),
    weights,
  };
}

type LineErrors = SplitEvaluation['itemErrors']['lines'][string];

/** The lines without the one being typed when it is still empty. */
function withoutBlank(lines: ItemLineDraft[], typing: string | null): ItemLineDraft[] {
  return lines.filter((l) => l.id !== typing || l.name.trim() !== '' || l.price.trim() !== '');
}

/**
 * An item: a tap on the row gives it to the chosen person or takes it back; a tap on its name or
 * price opens it to change (board ScanManualEdit).
 */
function ItemLine(props: {
  line: ItemLineDraft;
  price: number | null;
  errors: LineErrors | undefined;
  on: boolean;
  currency: string;
  nameOf: (id: string) => string;
  tones: ReadonlyMap<string, number>;
  onToggle: () => void;
  onEdit: (focus: EditFocus) => void;
}) {
  const { line } = props;
  const c = t.sheets.items;
  const price = props.price === null ? line.price : formatAmount(props.price, props.currency);
  const who =
    line.assignees.length === 0 ? c.nobody : c.shared(line.assignees.map(props.nameOf).join(', '));
  const { nameError, priceError } = lineErrors(line, props.errors, false, props.currency);
  const error = nameError ?? priceError;
  const errorId = `items-view-error-${line.id}`;
  return (
    <li>
      <div className="items-view__item">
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
        <button
          type="button"
          className="items-view__name"
          aria-label={c.editName(line.name)}
          onClick={() => props.onEdit('name')}
        >
          {line.name}
        </button>
        <span className="items-view__avatars" aria-hidden="true">
          {line.assignees.map((id) => (
            <MemberAvatar key={id} name={props.nameOf(id)} index={props.tones.get(id) ?? 0} />
          ))}
        </span>
        <button
          type="button"
          className="items-view__price"
          aria-label={c.editPrice(line.name)}
          onClick={() => props.onEdit('price')}
        >
          {props.price === null
            ? line.price
            : `${props.price < 0 ? '−' : ''}${amountToInputText(props.price, props.currency)}`}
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

/**
 * An item being typed in or changed: its name and price (board ScanManual). A typed item that is
 * changed also has a remove button and says how to change the others (board ScanManualEdit).
 */
function TypingLine(props: {
  line: ItemLineDraft;
  errors: LineErrors | undefined;
  currency: string;
  focus: EditFocus;
  onPatch: (patch: Partial<ItemLineDraft>) => void;
  onRemove?: () => void;
}) {
  const c = t.sheets.items;
  const { line, focus } = props;
  const nameRef = useRef<HTMLInputElement>(null);
  const priceRef = useRef<HTMLInputElement>(null);
  useEffect(() => (focus === 'price' ? priceRef : nameRef).current?.focus(), [focus]);
  const { nameError, priceError } = lineErrors(line, props.errors, true, props.currency);
  return (
    <li className="items-view__typing">
      <input
        className="items-view__name-input"
        aria-label={c.name}
        aria-invalid={nameError === null ? undefined : true}
        aria-describedby={nameError === null ? undefined : `items-view-name-${line.id}`}
        placeholder={c.name}
        autoComplete="off"
        ref={nameRef}
        value={line.name}
        onChange={(e) => props.onPatch({ name: e.target.value })}
      />
      <label className="items-view__price-input">
        <span aria-hidden="true">{currencySymbol(props.currency)}</span>
        <input
          ref={priceRef}
          aria-label={c.price}
          aria-invalid={priceError === null ? undefined : true}
          aria-describedby={priceError === null ? undefined : `items-view-price-${line.id}`}
          inputMode="decimal"
          placeholder="0.00"
          autoComplete="off"
          value={line.price}
          onChange={(e) => props.onPatch({ price: e.target.value })}
        />
      </label>
      {props.onRemove === undefined ? null : (
        <button
          type="button"
          className="items-view__remove"
          aria-label={c.remove(line.name)}
          onClick={props.onRemove}
        >
          <TrashIcon className="icon" />
        </button>
      )}
      {nameError === null ? null : (
        <p id={`items-view-name-${line.id}`} className="field__error">
          {nameError}
        </p>
      )}
      {priceError === null ? null : (
        <p id={`items-view-price-${line.id}`} className="field__error">
          {priceError}
        </p>
      )}
      {props.onRemove === undefined ? null : <p className="items-view__edit-hint">{c.editHint}</p>}
    </li>
  );
}

function priceMessage(error: AmountError, digits: number, currency: string): string {
  return error === 'empty' || error === 'zero' || error === 'invalid' || error === 'negative'
    ? t.expenses.items.errorPrice
    : amountMessage(error, digits, currency);
}

/**
 * The errors of a line. An open line is being typed in: show only a price that is typed and
 * wrong. A closed line shows every problem, so the person sees what is left to fix.
 */
function lineErrors(
  line: ItemLineDraft,
  errs: LineErrors | undefined,
  open: boolean,
  currency: string,
) {
  const parsed = parseAmountText(line.price, currency, { allowNegative: true });
  const nameProblem = errs?.name ?? null;
  const nameError =
    nameProblem !== null && (!open || nameProblem !== 'empty')
      ? itemNameMessage(nameProblem)
      : null;
  const priceShown = Boolean(errs?.price) && (!open || line.price.trim() !== '');
  const priceError =
    priceShown && !parsed.ok ? priceMessage(parsed.error, parsed.digits, currency) : null;
  const priceText = parsed.ok ? formatAmount(parsed.amount, currency) : '';
  return { nameError, priceError, priceText };
}
