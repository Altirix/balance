import { useId, useRef, useState } from 'react';
import type { ServiceSplit, ServiceSplitMode } from '@balance/schema';
import { BottomSheet } from '../../components/BottomSheet';
import { Card, Row, Rows } from '../../components/Card';
import { Segments } from '../../components/Segments';
import { MemberAvatar } from '../../components/MemberAvatar';
import { CheckIcon, TrashIcon } from '../../components/icons';
import { useModal } from '../../components/useModal';
import { currencySymbol } from '../../features/currency/format';
import { amountToInputText } from '../../features/expenses/format';
import {
  amountAtRate,
  canAddGroup,
  cleanRate,
  rateOf,
  removeFee,
  removeTaxLine,
  setFee,
  setTaxLine,
  taxBase,
  tickItem,
  toAllItems,
  toSomeItems,
  type ExtraField,
  type TaxLine,
} from '../../features/expenses/item-extras';
import type { MemberOption } from '../../features/expenses/members';
import { parseAmountText } from '../../features/expenses/money-input';
import {
  SERVICE_SPLIT_MODES,
  chooseServiceMember,
  chooseServiceMode,
  defaultServiceSplit,
} from '../../features/expenses/service-split';
import type { FeeDraft, ItemsDraft } from '../../features/expenses/split-draft';
import { t } from '../../i18n';
import { TextRow } from './DetailsCard';
import '../../styles/item-sheet.css';

/*
 * One tax, tip, service charge or discount in a sheet over the list (boards ScanItemsChargeTax,
 * ScanItemsChargeSome, ScanItemsChargeFee): its name over the amount typed in place, a Details
 * card (rate, already in the prices, all or some items), the items it is on, how it is split, and
 * Delete charge. Every change is patched at once, so closing the sheet keeps it.
 */

const c = () => t.sheets.items;

/** The tax line, the fee (by ID) or the field the sheet edits. */
export type ChargeOf = { tax: TaxLine } | { fee: string } | { field: ExtraField };

export interface ChargeSheetProps {
  charge: ChargeOf;
  items: ItemsDraft;
  currency: string;
  members: readonly MemberOption[];
  meId: string;
  tones: ReadonlyMap<string, number>;
  /** "Some items" or "All items" moves the tax to another line: the sheet follows it. */
  onMove: (code: string | null, items: ItemsDraft) => void;
  onChange: (items: ItemsDraft) => void;
  onClose: () => void;
}

function minor(text: string, currency: string): number | null {
  const parsed = parseAmountText(text, currency, { allowZero: true, emptyIsZero: true });
  return parsed.ok ? parsed.amount : null;
}

/** The value of the items: what a percent of the service charge is taken of. */
export function itemsValue(items: ItemsDraft, currency: string): number {
  return items.lines.reduce((sum, l) => sum + Math.max(0, minor(l.price, currency) ?? 0), 0);
}

export function ChargeSheet(props: ChargeSheetProps) {
  const uid = useId();
  const { rootRef, keepRef, onKeyDown } = useModal(props.onClose, false);
  const { charge } = props;
  const fee = 'fee' in charge ? props.items.fees?.find((f) => f.id === charge.fee) : undefined;
  const label =
    'tax' in charge
      ? c().extras.tax
      : 'field' in charge
        ? c().extras[charge.field]
        : fee?.name.trim() || c().unnamedFee;
  return (
    <BottomSheet
      look="cat"
      modal={{ rootRef, onKeyDown }}
      titleId={`${uid}-title`}
      title={c().charge}
      closeLabel={t.common.done}
      closeRef={keepRef}
      className="item-sheet charge-sheet"
      onClose={props.onClose}
    >
      {'tax' in charge ? (
        <TaxCharge {...props} line={charge.tax} label={label} />
      ) : 'field' in charge ? (
        <FieldCharge {...props} field={charge.field} label={label} />
      ) : fee === undefined ? null : (
        <FeeCharge {...props} fee={fee} label={label} />
      )}
    </BottomSheet>
  );
}

/** The name over the amount typed in place, in the item sheet's hero. */
function ChargeHero(props: {
  label: string;
  amount: string;
  currency: string;
  onAmount: (text: string) => void;
  /** A fee's own name, typed in place of the label (boards ScanItemsChargeFee, ChargeNew). */
  name?: { text: string; onChange: (text: string) => void };
  /** How a charge with no choice of split is shared, as a plain line under the amount. */
  note?: string;
}) {
  return (
    <div className="item-sheet__hero">
      {props.name === undefined ? (
        <p className="charge-sheet__name">{props.label}</p>
      ) : (
        <input
          className="item-sheet__name typed-line"
          aria-label={c().feeName}
          placeholder={c().feeNameHint}
          autoComplete="off"
          value={props.name.text}
          onChange={(e) => props.name?.onChange(e.target.value)}
        />
      )}
      <label className="amount-hero__amount charge-sheet__amount">
        <span className="amount-hero__sign" aria-hidden="true">
          {currencySymbol(props.currency)}
        </span>
        <input
          className="typed-line"
          aria-label={c().amount(props.label)}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.00"
          size={6}
          value={props.amount}
          onChange={(e) => props.onAmount(e.target.value)}
        />
      </label>
      {props.note === undefined ? null : <p className="charge-sheet__note">{props.note}</p>}
    </div>
  );
}

function DeleteCharge({ onDelete }: { onDelete: () => void }) {
  return (
    <button type="button" className="card-button card-button--danger" onClick={onDelete}>
      <TrashIcon className="icon" />
      {c().deleteCharge}
    </button>
  );
}

/** A tax line: rate and amount fill each other in; all items or the ticked ones. */
function TaxCharge(props: ChargeSheetProps & { line: TaxLine; label: string }) {
  const { items, currency, line } = props;
  const uid = useId();
  const code = line.code;
  const base = taxBase(items, code, currency);
  const [amountText, setAmountText] = useState(() =>
    line.amount === 0 ? '' : amountToInputText(line.amount, currency),
  );
  const [rateText, setRateText] = useState(
    () => line.rate ?? rateOf(base, line.amount, items.taxIncluded) ?? '',
  );
  // The rate leads once typed: ticking an item works the amount out again.
  const rateLeads = useRef(line.rate !== null);
  const storedRate = (text: string) => (code === null ? null : cleanRate(text));

  const onRate = (text: string) => {
    setRateText(text);
    rateLeads.current = true;
    const amount = amountAtRate(base, text, items.taxIncluded);
    if (amount === null) return;
    setAmountText(amount === 0 ? '' : amountToInputText(amount, currency));
    props.onChange(setTaxLine(items, code, amount, storedRate(text), currency));
  };
  const onAmount = (text: string) => {
    setAmountText(text);
    rateLeads.current = false;
    const amount = minor(text, currency);
    if (amount === null) return;
    setRateText(rateOf(base, amount, items.taxIncluded) ?? '');
    props.onChange(setTaxLine(items, code, amount, null, currency));
  };
  const onTick = (lineId: string, on: boolean) => {
    if (code === null) return;
    let next = tickItem(items, code, lineId, on);
    const newBase = taxBase(next, code, currency);
    const amount = rateLeads.current ? amountAtRate(newBase, rateText, items.taxIncluded) : null;
    if (amount !== null) {
      next = setTaxLine(next, code, amount, storedRate(rateText), currency);
      setAmountText(amount === 0 ? '' : amountToInputText(amount, currency));
    } else {
      setRateText(rateOf(newBase, line.amount, items.taxIncluded) ?? '');
    }
    props.onChange(next);
  };
  const onIncluded = (included: boolean) => {
    const amount = minor(amountText, currency);
    if (amount !== null) setRateText(rateOf(base, amount, included) ?? '');
    props.onChange({ ...items, taxIncluded: included });
  };
  const onApplies = (some: boolean) => {
    if (some === (code !== null)) return;
    if (some) {
      const made = toSomeItems(items, currency);
      props.onMove(made.code, made.items);
    } else if (code !== null) {
      props.onMove(null, toAllItems(items, code, currency));
    }
  };
  return (
    <>
      <ChargeHero
        label={props.label}
        amount={amountText}
        currency={currency}
        onAmount={onAmount}
        note={c().sharedByValue}
      />
      <Card id={`${uid}-details`} title={t.sheets.item.details}>
        <Rows>
          <TextRow
            id={`${uid}-rate`}
            label={c().rateLabel}
            value={rateText}
            placeholder="—"
            inputMode="decimal"
            error={null}
            onChange={onRate}
          />
          <Row label={c().alreadyIncluded}>
            <input
              type="checkbox"
              className="charge-sheet__check"
              aria-label={c().alreadyIncluded}
              checked={items.taxIncluded}
              onChange={(e) => onIncluded(e.target.checked)}
            />
          </Row>
          <li className="charge-sheet__tabs">
            <Segments
              label={c().appliesTo}
              options={['all', 'some'] as const}
              value={code === null ? 'all' : 'some'}
              name={(o) => (o === 'all' ? c().allItems : c().someItems)}
              disabled={(o) => o === 'some' && code === null && !canAddGroup(items)}
              onChange={(o) => onApplies(o === 'some')}
            />
          </li>
        </Rows>
      </Card>
      {code === null ? null : (
        <TaxItems items={items} code={code} id={`${uid}-on`} onTick={onTick} />
      )}
      <DeleteCharge
        onDelete={() => {
          props.onChange(removeTaxLine(items, code, currency));
          props.onClose();
        }}
      />
    </>
  );
}

/** "On these items": a tick for each item. The last one ticked stays: never a tax on no item. */
function TaxItems(props: {
  items: ItemsDraft;
  code: string;
  id: string;
  onTick: (lineId: string, on: boolean) => void;
}) {
  const { items, code } = props;
  const ticked = items.lines.filter((l) => l.taxCode === code).length;
  return (
    <Card id={props.id} title={c().onTheseItems}>
      <Rows>
        {items.lines.map((l) => (
          <li key={l.id} className="split-line">
            <label className="charge-sheet__tick">
              <input
                type="checkbox"
                checked={l.taxCode === code}
                disabled={l.taxCode === code && ticked === 1}
                onChange={(e) => props.onTick(l.id, e.target.checked)}
              />
              <span className="charge-sheet__circle" aria-hidden="true">
                <CheckIcon className="icon" />
              </span>
              <span className="split-line__name">{l.name}</span>
            </label>
            <span className="split-line__amount">{l.price}</span>
          </li>
        ))}
      </Rows>
    </Card>
  );
}

/** A tip or discount: its amount and its split, like a fee's. */
function FieldCharge(props: ChargeSheetProps & { field: ExtraField; label: string }) {
  const { items, field } = props;
  const uid = useId();
  const key = field === 'tip' ? 'tipSplit' : 'discountSplit';
  const { rateText, onAmount, onRate } = useValueRate(items, props.currency, items[field], (text) =>
    props.onChange({ ...items, [field]: text }),
  );
  return (
    <>
      <ChargeHero
        label={props.label}
        amount={items[field]}
        currency={props.currency}
        onAmount={onAmount}
      />
      <Card id={`${uid}-details`} title={t.sheets.item.details}>
        <Rows>
          <TextRow
            id={`${uid}-rate`}
            label={c().rateLabel}
            value={rateText}
            placeholder="—"
            inputMode="decimal"
            error={null}
            onChange={onRate}
          />
          <SplitChoice
            {...props}
            split={items[key] ?? defaultServiceSplit()}
            onSplit={(split) => props.onChange({ ...items, [key]: split })}
          />
        </Rows>
      </Card>
      <DeleteCharge
        onDelete={() => {
          props.onChange({ ...items, [field]: '' });
          props.onClose();
        }}
      />
    </>
  );
}

/**
 * The amount of a fee, tip or discount and its rate of the items' value: each fills the other in.
 * `setAmount` writes the amount text to the draft.
 */
function useValueRate(
  items: ItemsDraft,
  currency: string,
  amountText: string,
  setAmount: (text: string) => void,
) {
  const value = itemsValue(items, currency);
  const [rateText, setRateText] = useState(
    () => rateOf(value, minor(amountText, currency) ?? 0) ?? '',
  );
  const onAmount = (text: string) => {
    setAmount(text);
    const amount = minor(text, currency);
    if (amount !== null) setRateText(amount === 0 ? '' : (rateOf(value, amount) ?? ''));
  };
  const onRate = (text: string) => {
    setRateText(text);
    const amount = amountAtRate(value, text);
    if (amount !== null) setAmount(amount === 0 ? '' : amountToInputText(amount, currency));
  };
  return { rateText, onAmount, onRate };
}

/** A fee (delivery, service charge): its amount, a rate of the items' value, and its split. */
function FeeCharge(props: ChargeSheetProps & { fee: FeeDraft; label: string }) {
  const { items, currency, fee } = props;
  const uid = useId();
  const { rateText, onAmount, onRate } = useValueRate(items, currency, fee.amount, (amount) =>
    props.onChange(setFee(items, fee.id, { amount })),
  );
  return (
    <>
      <ChargeHero
        label={props.label}
        amount={fee.amount}
        currency={currency}
        onAmount={onAmount}
        name={{
          text: fee.name,
          onChange: (name) => props.onChange(setFee(items, fee.id, { name })),
        }}
      />
      <Card id={`${uid}-details`} title={t.sheets.item.details}>
        <Rows>
          <TextRow
            id={`${uid}-rate`}
            label={c().rateLabel}
            value={rateText}
            placeholder="—"
            inputMode="decimal"
            error={null}
            onChange={onRate}
          />
          <SplitChoice
            {...props}
            split={fee.split}
            onSplit={(split) => props.onChange(setFee(items, fee.id, { split }))}
          />
        </Rows>
      </Card>
      <DeleteCharge
        onDelete={() => {
          props.onChange(removeFee(items, fee.id));
          props.onClose();
        }}
      />
    </>
  );
}

/**
 * The split rows in the Details card of a fee, a tip or a discount: By item value | Equally | One
 * person, then a row per person for One person.
 */
function SplitChoice(
  props: ChargeSheetProps & { split: ServiceSplit; onSplit: (split: ServiceSplit) => void },
) {
  const { members, meId, split } = props;
  const uid = useId();
  const fallback = members.some((m) => m.id === meId) ? meId : (members[0]?.id ?? meId);
  const choose = (mode: ServiceSplitMode) =>
    props.onSplit(chooseServiceMode(split, mode, fallback));
  const payer = split.mode === 'member' ? split.member_id : null;
  return (
    <>
      <li className="charge-sheet__tabs">
        <Segments
          label={c().splitIt}
          options={SERVICE_SPLIT_MODES}
          value={split.mode}
          name={(mode) => c().serviceModes[mode]}
          onChange={choose}
        />
      </li>
      {payer === null
        ? null
        : members.map((m) => (
            <li key={m.id} className="split-line">
              <label className="charge-sheet__tick charge-sheet__tick--person">
                <MemberAvatar name={m.name} index={props.tones.get(m.id) ?? 0} />
                <span className="split-line__name">{m.id === meId ? c().you : m.name}</span>
                <input
                  type="radio"
                  name={`${uid}-payer`}
                  checked={m.id === payer}
                  onChange={() => props.onSplit(chooseServiceMember(m.id))}
                />
                <span className="charge-sheet__circle" aria-hidden="true">
                  <CheckIcon className="icon" />
                </span>
              </label>
            </li>
          ))}
    </>
  );
}
