import { useEffect, useRef, useState } from 'react';
import { MAX_RECEIPT_ITEMS } from '@balance/schema';
import { MemberAvatar } from '../../components/MemberAvatar';
import { PageHeader } from '../../components/PageHeader';
import { CheckIcon, PlusIcon } from '../../components/icons';
import { currencySymbol } from '../../features/currency/format';
import { amountToInputText, formatAmount } from '../../features/expenses/format';
import { itemsGap, type ItemsGap } from '../../features/expenses/items-card';
import type { MemberOption } from '../../features/expenses/members';
import { parseAmountText } from '../../features/expenses/money-input';
import {
  newItemLine,
  type ItemLineDraft,
  type ItemsDraft,
  type SplitEvaluation,
} from '../../features/expenses/split-draft';
import { t } from '../../i18n';
import { ItemExtras, lineErrors } from './ItemEditorParts';
import '../../styles/items-view.css';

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
  // The line being typed in; it opens on "+ Add item".
  const [typing, setTyping] = useState<string | null>(null);
  const chosen = members.find((m) => m.id === chosenId);
  const isMe = chosenId === props.meId;
  const nameOf = (id: string) => members.find((m) => m.id === id)?.name ?? '?';

  const setLines = (lines: ItemLineDraft[]) => props.onChange({ ...items, lines });
  const patchLine = (id: string, patch: Partial<ItemLineDraft>) =>
    setLines(items.lines.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  const toggle = (line: ItemLineDraft) =>
    patchLine(
      line.id,
      toggleAssignee(
        line,
        chosenId,
        members.map((m) => m.id),
      ),
    );
  const atLimit = items.lines.length >= MAX_RECEIPT_ITEMS;
  const add = () => {
    if (atLimit) return;
    const line = newItemLine();
    setLines([...withoutBlank(items.lines, typing), line]);
    setTyping(line.id);
  };
  const done = () => {
    setLines(withoutBlank(items.lines, typing));
    props.onDone();
  };

  const priceOf = (line: ItemLineDraft) => {
    const parsed = parseAmountText(line.price, currency, { allowNegative: true });
    return parsed.ok ? parsed.amount : null;
  };
  const itemsSum = items.lines.reduce((sum, l) => sum + (priceOf(l) ?? 0), 0);
  // While an item is being typed the receipt cannot be worked out: the last one that could counts.
  const lastPreview = useRef(evaluation.preview);
  if (evaluation.preview !== null) lastPreview.current = evaluation.preview;
  const preview = evaluation.preview ?? lastPreview.current;
  const mine = preview?.members.find((m) => m.member_id === chosenId)?.total ?? 0;
  // While an item is still being typed the receipt has no total yet: the prices so far count.
  const gap = itemsGap(total, evaluation.receiptTotal ?? itemsSum);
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
      <WhoseHead whose={whose} itemsSum={itemsSum} total={total} currency={currency} />
      <ul aria-labelledby="items-view-whose" className="items-view__lines">
        {items.lines.map((line) =>
          line.id === typing ? (
            <TypingLine
              key={line.id}
              line={line}
              errors={evaluation.itemErrors.lines[line.id]}
              currency={currency}
              onPatch={(patch) => patchLine(line.id, patch)}
            />
          ) : (
            <ItemLine
              key={line.id}
              line={line}
              price={priceOf(line)}
              errors={evaluation.itemErrors.lines[line.id]}
              on={line.assignees.includes(chosenId)}
              currency={currency}
              nameOf={nameOf}
              tones={props.tones}
              onToggle={() => {
                setLines(withoutBlank(items.lines, typing));
                setTyping(null);
                toggle(line);
              }}
            />
          ),
        )}
      </ul>
      {typing === null ? null : <p className="items-view__hint">{c.hint}</p>}
      <button type="button" className="items-view__add" disabled={atLimit} onClick={add}>
        <PlusIcon className="icon" />
        {c.add}
      </button>
      {atLimit ? (
        <p className="field__hint" role="status">
          {t.expenses.items.limitReached(MAX_RECEIPT_ITEMS)}
        </p>
      ) : null}
      {/* Interim until the design for tax, tip and service is approved (G116): the old fields. */}
      <ItemExtras
        items={items}
        onChange={props.onChange}
        members={members as MemberOption[]}
        currency={currency}
        fallbackMemberId={chosenId}
      />
      <div className="form-actions">
        <p role="status" aria-label={c.summary} className="form-actions__summary">
          {whose} <strong>{formatAmount(mine, currency)}</strong>
          <GapText gap={gap} currency={currency} />
        </p>
        <button type="button" className="button button--block" onClick={done}>
          {c.done}
        </button>
      </div>
    </section>
  );
}

/** "Your items" and "Items €19.30 of €38.00" (board ScanManual). */
function WhoseHead(props: {
  whose: string;
  itemsSum: number;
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
        {c.itemsOf} <strong>{formatAmount(props.itemsSum, props.currency)}</strong>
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

/** An item: a tap gives it to the chosen person or takes it back. */
function ItemLine(props: {
  line: ItemLineDraft;
  price: number | null;
  errors: LineErrors | undefined;
  on: boolean;
  currency: string;
  nameOf: (id: string) => string;
  tones: ReadonlyMap<string, number>;
  onToggle: () => void;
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
      <button
        type="button"
        className="items-view__line"
        aria-pressed={props.on}
        aria-label={c.toggle(line.name, price, who)}
        aria-describedby={error === null ? undefined : errorId}
        onClick={props.onToggle}
      >
        <span className="items-view__check" aria-hidden="true">
          {props.on ? <CheckIcon className="icon" /> : null}
        </span>
        <span className="items-view__name">{line.name}</span>
        {line.assignees.length === 0 ? (
          <span className="items-view__nobody">{c.nobody}</span>
        ) : (
          <span className="items-view__avatars">
            {line.assignees.map((id) => (
              <MemberAvatar key={id} name={props.nameOf(id)} index={props.tones.get(id) ?? 0} />
            ))}
          </span>
        )}
        <span className="items-view__price">
          {props.price === null
            ? line.price
            : `${props.price < 0 ? '−' : ''}${amountToInputText(props.price, props.currency)}`}
        </span>
      </button>
      {error === null ? null : (
        <p id={errorId} className="field__error">
          {error}
        </p>
      )}
    </li>
  );
}

/** The item being typed in: its name and price (board ScanManual). */
function TypingLine(props: {
  line: ItemLineDraft;
  errors: LineErrors | undefined;
  currency: string;
  onPatch: (patch: Partial<ItemLineDraft>) => void;
}) {
  const c = t.sheets.items;
  const { line } = props;
  // A new line is typed in at once.
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => nameRef.current?.focus(), []);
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
    </li>
  );
}
