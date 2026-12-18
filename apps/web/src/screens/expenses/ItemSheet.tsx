import { stripForbiddenChars } from '@balance/schema';
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { ItemTaxGroup } from '@balance/schema';
import { Money } from '../../components/AmountHero';
import { BottomSheet } from '../../components/BottomSheet';
import { Card, Rows, Row, SelectRow } from '../../components/Card';
import { CloseIcon, PlusIcon, TrashIcon } from '../../components/icons';
import { useModal } from '../../components/useModal';
import { amountToInputText, formatAmount } from '../../features/expenses/format';
import {
  itemNumbers,
  MAX_QUANTITY,
  withDiscount,
  withEach,
  withQuantity,
  withTotal,
} from '../../features/expenses/item-numbers';
import type { ItemLineDraft } from '../../features/expenses/split-draft';
import { t } from '../../i18n';
import { FieldProblems, problemsOf } from '../../components/FieldRow';
import { TextRow } from './DetailsCard';
import '../../styles/item-sheet.css';

interface ItemSheetProps {
  line: ItemLineDraft;
  /** A new item from "Add item": its name takes focus, to type it in. */
  isNew?: boolean;
  /** What is wrong with the name, or null. */
  nameError?: string | null;
  currency: string;
  /** The tax groups of the receipt; the Tax row shows only when there are some. */
  taxGroups: readonly ItemTaxGroup[];
  /** Where the line was read on the receipt photos (a peek canvas), or null. */
  peek?: ReactNode;
  /**
   * The places of the line in place of the peek: a scanned line's, with "Not a X" and
   * "Split all", or the kept places of a saved line.
   */
  places?: ReactNode;
  /** What each reader found on the line, above its details (board ScanItemsReads). */
  reads?: ReactNode;
  /** Rows at the end of the Details card: "Combine with…" on a scanned receipt. */
  combine?: ReactNode;
  /** The "Who had it" card under the details, in Assign items (board ScanItemsWho). */
  who?: ReactNode;
  returnRef?: RefObject<HTMLElement | null>;
  /** Wide windows: the column the item shows in, in place of a sheet (board ScanItemsDeskItem). */
  panelTarget?: HTMLElement | null;
  onPatch: (patch: Partial<ItemLineDraft>) => void;
  onDelete: () => void;
  onClose: () => void;
}

type MoneyField = 'each' | 'total' | 'discount';

/**
 * One receipt item in a sheet over the list (board ScanItemsSheet): where it was read, its name
 * typed in place, the line total, and a Details card with Quantity − n +, Each, Total, Discount
 * and Tax. Every change is patched on the line at once, so closing the sheet keeps it.
 */
export function ItemSheet(props: ItemSheetProps) {
  if (props.panelTarget == null) return <ItemModal {...props} />;
  return createPortal(<ItemPanel {...props} />, props.panelTarget);
}

/** On a phone: the item in a sheet over the list. */
function ItemModal(props: ItemSheetProps) {
  const uid = useId();
  const { rootRef, keepRef, onKeyDown } = useModal(props.onClose, false, props.returnRef);
  return (
    <BottomSheet
      look="cat"
      modal={{ rootRef, onKeyDown }}
      titleId={`${uid}-title`}
      title={t.sheets.item.title}
      closeLabel={t.common.done}
      closeRef={keepRef}
      className="item-sheet"
      onClose={props.onClose}
    >
      <ItemBody {...props} />
    </BottomSheet>
  );
}

/**
 * On a wide window (board ScanItemsDeskItem): the item in a column beside the list, not a modal.
 * × (Done) or Escape closes it, as another row opens another item.
 */
function ItemPanel(props: ItemSheetProps) {
  const uid = useId();
  return (
    <section
      className="item-sheet item-panel"
      aria-labelledby={`${uid}-title`}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        props.onClose();
      }}
    >
      {/* The phone sheet's head: the title and × (Done). Every change is already kept. */}
      <div className="sheet__head">
        <h2 id={`${uid}-title`} className="sheet__title">
          {t.sheets.item.title}
        </h2>
        <button
          type="button"
          className="icon-button icon-button--framed"
          aria-label={t.common.done}
          onClick={props.onClose}
        >
          <CloseIcon className="icon" />
        </button>
      </div>
      <ItemBody {...props} />
    </section>
  );
}

/** What the item shows: its places, name and total, Details, Who had it and Delete item. */
function ItemBody(props: ItemSheetProps) {
  const { line, currency } = props;
  const s = t.sheets.item;
  const uid = useId();
  const n = itemNumbers(line, currency);
  // Text being typed into a money row, kept until it reads; null shows the line's own value.
  const [typing, setTyping] = useState<Partial<Record<MoneyField, string>>>({});
  const [invalid, setInvalid] = useState<MoneyField | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const isNew = props.isNew === true;
  useEffect(() => {
    if (isNew) nameRef.current?.focus();
  }, [isNew]);

  const shown: Record<MoneyField, string> = {
    each: n.each === null ? '' : amountToInputText(n.each, currency),
    total: line.price,
    discount: n.discount === 0 ? '' : amountToInputText(n.discount, currency),
  };
  const apply = { each: withEach, total: withTotal, discount: withDiscount };

  const type = (field: MoneyField, text: string) => {
    setTyping((x) => ({ ...x, [field]: text }));
    const patch = apply[field](line, text, currency);
    if (patch === null) return;
    setInvalid(null);
    props.onPatch(patch);
  };
  const leave = (field: MoneyField) => {
    const text = typing[field];
    if (text === undefined) return;
    if (apply[field](line, text, currency) === null && text.trim() !== '') setInvalid(field);
    else setTyping((x) => ({ ...x, [field]: undefined }));
  };
  const errorOf = (field: MoneyField) =>
    invalid !== field ? null : field === 'discount' ? s.discountTooBig : s.invalid;
  const moneyRow = (field: MoneyField, label: string, placeholder = '') => (
    <TextRow
      id={`${uid}-${field}`}
      label={label}
      value={typing[field] ?? shown[field]}
      placeholder={placeholder}
      inputMode="decimal"
      error={errorOf(field)}
      onChange={(text) => type(field, text)}
      onBlur={() => leave(field)}
    />
  );

  const codes = ['', ...props.taxGroups.map((g) => g.code)];
  const taxName = (code: string) => {
    if (code === '') return s.noTax;
    const group = props.taxGroups.find((g) => g.code === code);
    return group?.rate === undefined ? code : s.taxRate(String(group.rate));
  };

  return (
    <>
      {props.places ??
        (props.peek == null ? null : (
          <figure className="item-sheet__peek" aria-label={s.peek}>
            {props.peek}
          </figure>
        ))}
      <ItemHero
        nameRef={nameRef}
        errorId={`${uid}-name-error`}
        line={line}
        currency={currency}
        nameError={props.nameError}
        onName={(name) => props.onPatch({ name })}
      />
      {props.reads}
      <Card id={`${uid}-details`} title={s.details}>
        <Rows>
          <QuantityRow
            quantity={n.quantity}
            onChange={(q) => props.onPatch(withQuantity(line, q, currency))}
          />
          {moneyRow('each', s.eachLabel)}
          {moneyRow('total', s.total)}
          {moneyRow('discount', s.discount, s.none)}
          {props.taxGroups.length === 0 ? null : (
            <SelectRow
              id={`${uid}-tax`}
              label={s.tax}
              value={line.taxCode ?? ''}
              options={codes}
              name={taxName}
              onChange={(code) => props.onPatch({ taxCode: code === '' ? undefined : code })}
            />
          )}
          {props.combine}
        </Rows>
      </Card>
      <FieldProblems
        problems={problemsOf(
          (['each', 'total', 'discount'] as const).map((field) => ({
            id: `${uid}-${field}`,
            label: { each: s.eachLabel, total: s.total, discount: s.discount }[field],
            value: typing[field] ?? shown[field],
            error: errorOf(field),
          })),
        )}
      />
      {props.who}
      <button type="button" className="card-button card-button--danger" onClick={props.onDelete}>
        <TrashIcon className="icon" />
        {s.delete}
      </button>
    </>
  );
}

/** The item's name, typed in place, over its big total (and "n × £each" past one). */
function ItemHero(props: {
  nameRef: RefObject<HTMLInputElement | null>;
  errorId: string;
  line: ItemLineDraft;
  currency: string;
  nameError?: string | null;
  onName: (name: string) => void;
}) {
  const { line, currency, nameError } = props;
  const s = t.sheets.item;
  const n = itemNumbers(line, currency);
  return (
    <div className="item-sheet__hero">
      <input
        ref={props.nameRef}
        className="item-sheet__name typed-line"
        placeholder={s.name}
        aria-invalid={nameError ? true : undefined}
        aria-describedby={nameError ? props.errorId : undefined}
        aria-label={s.name}
        value={line.name}
        autoComplete="off"
        onChange={(e) => props.onName(stripForbiddenChars(e.target.value, false))}
      />
      {nameError ? (
        <p id={props.errorId} className="field__error">
          {nameError}
        </p>
      ) : null}
      <p className="amount-hero__amount">
        {n.total === null ? line.price : <Money text={formatAmount(n.total, currency)} />}
      </p>
      {n.quantity > 1 && n.each !== null ? (
        <p className="item-sheet__each">{s.each(n.quantity, formatAmount(n.each, currency))}</p>
      ) : null}
    </div>
  );
}

/** Quantity − n +: the price of one stays and the total follows. */
function QuantityRow({ quantity, onChange }: { quantity: number; onChange: (q: number) => void }) {
  const s = t.sheets.item;
  return (
    <Row label={s.quantity}>
      <CountStepper
        count={quantity}
        label={s.quantity}
        lessLabel={s.less}
        moreLabel={s.more}
        min={1}
        onChange={onChange}
      />
    </Row>
  );
}

/** − n + of the item sheet: the quantity, and how many of it a person had (Who had it). */
export function CountStepper(props: {
  count: number;
  label: string;
  lessLabel: string;
  moreLabel: string;
  /** The lowest count − goes to: 1 for a quantity, 0 (off the item) for a person. */
  min: number;
  onChange: (count: number) => void;
}) {
  const { count } = props;
  return (
    <span className="item-sheet__stepper">
      <button
        type="button"
        className="icon-button"
        aria-label={props.lessLabel}
        disabled={count <= props.min}
        onClick={() => props.onChange(count - 1)}
      >
        −
      </button>
      <output className="item-sheet__count" aria-label={props.label}>
        {count}
      </output>
      <button
        type="button"
        className="icon-button"
        aria-label={props.moreLabel}
        disabled={count >= MAX_QUANTITY}
        onClick={() => props.onChange(count + 1)}
      >
        <PlusIcon className="icon" />
      </button>
    </span>
  );
}
