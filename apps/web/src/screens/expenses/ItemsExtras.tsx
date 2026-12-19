import type { ServiceSplit, ServiceSplitMode } from '@balance/schema';
import { useEffect, useId, useRef, useState } from 'react';
import { BottomSheet } from '../../components/BottomSheet';
import { Card, Row, Rows } from '../../components/Card';
import { TextRow } from '../../components/form/DetailsCard';
import { CheckIcon, PlusIcon, TrashIcon } from '../../components/icons';
import { MemberAvatar } from '../../components/MemberAvatar';
import { Segments } from '../../components/Segments';
import { useModal } from '../../components/useModal';
import { currencySymbol } from '../../features/currency/format';
import { amountToInputText } from '../../features/expenses/format';
import {
  amountForRate,
  canAddFee,
  canAddGroup,
  chargeRows,
  extraAmount,
  feeKey,
  itemsValue,
  rateForAmount,
  rateOf,
  removeFee,
  removeTaxLine,
  setFee,
  setTaxIncluded,
  startChargeTyping,
  taxBase,
  taxKey,
  tickTaxItem,
  toAllItems,
  toSomeItems,
  typeTaxAmount,
  typeTaxRate,
  type ChargeOf,
  type ChargeStep,
  type ChargeTyping,
  type ExtraField,
  type ExtraKey,
  type ExtraKind,
  type TaxLine,
} from '../../features/expenses/item-extras';
import type { MemberOption } from '../../features/expenses/members';
import {
  SERVICE_SPLIT_MODES,
  chooseServiceMember,
  chooseServiceMode,
  defaultServiceSplit,
} from '../../features/expenses/service-split';
import type { FeeDraft, ItemsDraft } from '../../features/expenses/split-draft';
import { t } from '../../i18n';
import '../../styles/items-extras.css';
import '../../styles/item-sheet.css';

/*
 * The rows under the items of Assign items (boards ScanManualTax, ScanManualExtras,
 * ScanManualCharges): each tax line, each fee, the discount and the tip, as grey rows that open
 * in a sheet. "Add tax, tip or charge" opens a menu of what can be added.
 */

export { feeKey, type ExtraKey, type ExtraKind };

interface ExtrasProps extends ChargeContext {
  open: ExtraKey | null;
  /** Open a row; `from` is the items to keep when they changed with it. */
  onOpen: (key: ExtraKey | null, from?: ItemsDraft) => void;
}

const c = () => t.sheets.items;

/** Tax lines, fees, discount, tip: shown when they have an amount or are open. */
export function ExtraRows(props: ExtrasProps) {
  const { items, currency, open } = props;
  const rows = chargeRows(items, currency, open);
  return (
    <>
      {rows.taxes.map((line) => (
        <ClosedRow
          key={taxKey(line.code)}
          label={c().extras.tax}
          sub={taxSub(items, line, currency)}
          amount={amountToInputText(line.amount, currency)}
          onOpen={() => props.onOpen(taxKey(line.code))}
        />
      ))}
      {rows.fees.map(({ fee, amount }) => (
        <ClosedRow
          key={fee.id}
          label={fee.name.trim() || c().unnamedFee}
          sub={feeSub(props, fee, amount)}
          amount={amountToInputText(amount, currency)}
          onOpen={() => props.onOpen(feeKey(fee.id))}
        />
      ))}
      {rows.fields.map((field) => (
        <ClosedRow
          key={field}
          label={c().extras[field]}
          sub={fieldSub(props, field)}
          amount={`${field === 'discount' ? '−' : ''}${amountToInputText(
            extraAmount(items, field, currency),
            currency,
          )}`}
          onOpen={() => props.onOpen(field)}
        />
      ))}
      {rows.open === null ? null : (
        <ChargeSheet
          key={open}
          charge={rows.open}
          extras={props}
          onMove={(code, next) => props.onOpen(taxKey(code), next)}
          onClose={() => props.onOpen(null)}
        />
      )}
    </>
  );
}

function taxSub(items: ItemsDraft, line: TaxLine, currency: string): string {
  const rate =
    line.rate ??
    (line.code === null ? null : rateOf(taxBase(items, line.code, currency), line.amount));
  if (items.taxIncluded) return rate === null ? c().included : c().withRate(rate, c().included);
  if (line.code === null) return c().byValue;
  const names = items.lines.filter((l) => l.taxCode === line.code).map((l) => l.name);
  return names.length === 0 ? c().onNoItems : c().onItems(line.rate, names.join(', '));
}

/** How a split rule other than by item value reads on its row, or null for by item value. */
function ruleSub(props: ExtrasProps, split: ServiceSplit | undefined): string | null {
  if (split?.mode === 'equal') return c().serviceEqual;
  if (split?.mode === 'member') {
    const name = props.members.find((m) => m.id === split.member_id)?.name ?? '?';
    return c().serviceTo(split.member_id === props.meId ? c().you : name);
  }
  return null;
}

function fieldSub(props: ExtrasProps, field: ExtraField): string {
  const rule = ruleSub(props, field === 'tip' ? props.items.tipSplit : props.items.discountSplit);
  return rule ?? (field === 'discount' ? c().discountByValue : c().byValue);
}

function feeSub(props: ExtrasProps, fee: FeeDraft, amount: number): string {
  const rule = ruleSub(props, fee.split);
  if (rule !== null) return rule;
  const rate = rateOf(itemsValue(props.items, props.currency), amount);
  return rate === null ? c().byValue : c().withRate(rate, c().byValue);
}

/** A closed row: its name, how it is shared, and its amount. A tap opens it. */
function ClosedRow(props: { label: string; sub: string; amount: string; onOpen: () => void }) {
  return (
    <li>
      <button type="button" className="items-extra" aria-expanded={false} onClick={props.onOpen}>
        <span className="items-extra__text">
          <span className="items-extra__label">{props.label}</span>
          <span className="items-extra__sub">{props.sub}</span>
        </span>
        <span className="items-extra__amount">{props.amount}</span>
      </button>
    </li>
  );
}

/** "Add tax, tip or charge" and its menu, above the button (board ScanManualExtras). */
export function AddExtra(props: {
  items: ItemsDraft;
  currency: string;
  onPick: (kind: ExtraKind) => void;
  /** Opening the menu closes the row that is open. */
  onMenu: () => void;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const headId = useId();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      const inside = e.target instanceof Node && box.current?.contains(e.target) === true;
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !inside) {
        setOpen(false);
      }
    };
    document.addEventListener('keydown', close);
    document.addEventListener('pointerdown', close);
    return () => {
      document.removeEventListener('keydown', close);
      document.removeEventListener('pointerdown', close);
    };
  }, [open]);
  const kinds: ExtraKind[] = ['tax', 'tip', 'service', 'discount'];
  const added = (kind: ExtraKind) => {
    if (kind === 'tax') return !canAddGroup(props.items);
    if (kind === 'service') return !canAddFee(props.items, props.currency);
    return extraAmount(props.items, kind, props.currency) > 0;
  };
  const note = (kind: ExtraKind) => (added(kind) ? c().alreadyAdded : c().extrasNotes[kind]);
  return (
    <div className="items-extras-add" ref={box}>
      <button
        type="button"
        className="add-row"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => {
          if (!open) props.onMenu();
          setOpen(!open);
        }}
      >
        <PlusIcon className="icon" />
        {c().addExtra}
      </button>
      {open ? (
        <div id={menuId} role="group" aria-labelledby={headId} className="items-extras-menu">
          <p id={headId} className="items-extras-menu__head">
            {c().extrasMenu}
          </p>
          {kinds.map((kind) => (
            <button
              key={kind}
              type="button"
              className="items-extras-menu__item"
              disabled={added(kind)}
              aria-label={c().extras[kind]}
              aria-describedby={note(kind) === '' ? undefined : `${menuId}-${kind}`}
              onClick={() => {
                setOpen(false);
                props.onPick(kind);
              }}
            >
              <span className="items-extras-menu__label">{c().extras[kind]}</span>
              {note(kind) === '' ? null : (
                <span id={`${menuId}-${kind}`} className="items-extras-menu__note">
                  {note(kind)}
                </span>
              )}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * One tax, tip, service charge or discount in a sheet over the list (boards ScanItemsChargeTax,
 * ScanItemsChargeSome, ScanItemsChargeFee): its name over the amount typed in place, a Details
 * card (rate, already in the prices, all or some items), the items it is on, how it is split, and
 * Delete charge. Every change is patched at once, so closing the sheet keeps it.
 */
function ChargeSheet(props: {
  charge: ChargeOf;
  extras: ChargeContext;
  /** "Some items" or "All items" moves the tax to another line: the sheet follows it. */
  onMove: (code: string | null, items: ItemsDraft) => void;
  onClose: () => void;
}) {
  const uid = useId();
  const { rootRef, keepRef, onKeyDown } = useModal(props.onClose, false);
  const { charge, extras } = props;
  // The sheet opens afresh for each charge (its key), with the text that charge shows.
  const [typing, setTyping] = useState(() =>
    startChargeTyping(charge, extras.items, extras.currency),
  );
  const fee = 'fee' in charge ? extras.items.fees?.find((f) => f.id === charge.fee) : undefined;
  const label =
    'tax' in charge
      ? c().extras.tax
      : 'field' in charge
        ? c().extras[charge.field]
        : fee?.name.trim() || c().unnamedFee;
  const sheet = { ctx: extras, typing, onTyping: setTyping, label, onClose: props.onClose };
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
        <TaxCharge {...sheet} line={charge.tax} onMove={props.onMove} />
      ) : 'field' in charge ? (
        <FieldCharge {...sheet} field={charge.field} />
      ) : fee === undefined ? null : (
        <FeeCharge {...sheet} fee={fee} />
      )}
    </BottomSheet>
  );
}

/** What a charge's sheet reads and changes: the items, and who can share the charge. */
interface ChargeContext {
  items: ItemsDraft;
  currency: string;
  members: readonly MemberOption[];
  meId: string;
  tones: ReadonlyMap<string, number>;
  onChange: (items: ItemsDraft) => void;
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

interface ChargeSheetPart {
  ctx: ChargeContext;
  /** Held by the sheet while it is open. */
  typing: ChargeTyping;
  onTyping: (typing: ChargeTyping) => void;
  label: string;
  onClose: () => void;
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
function TaxCharge(
  props: ChargeSheetPart & {
    line: TaxLine;
    /** "Some items" or "All items" moves the tax to another line: the sheet follows it. */
    onMove: (code: string | null, items: ItemsDraft) => void;
  },
) {
  const { items, currency, onChange } = props.ctx;
  const { line } = props;
  const uid = useId();
  const code = line.code;
  const { typing } = props;
  const apply = (step: ChargeStep) => {
    props.onTyping(step.typing);
    if (step.items !== null) onChange(step.items);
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
        amount={typing.amount}
        currency={currency}
        onAmount={(text) => apply(typeTaxAmount(typing, items, code, text, currency))}
        note={c().sharedByValue}
      />
      <Card id={`${uid}-details`} title={t.sheets.item.details}>
        <Rows>
          <TextRow
            id={`${uid}-rate`}
            label={c().rateLabel}
            value={typing.rate}
            placeholder="—"
            inputMode="decimal"
            error={null}
            onChange={(text) => apply(typeTaxRate(typing, items, code, text, currency))}
          />
          <Row label={c().alreadyIncluded}>
            <input
              type="checkbox"
              className="charge-sheet__check"
              aria-label={c().alreadyIncluded}
              checked={items.taxIncluded}
              onChange={(e) =>
                apply(setTaxIncluded(typing, items, code, e.target.checked, currency))
              }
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
        <TaxItems
          items={items}
          code={code}
          id={`${uid}-on`}
          onTick={(lineId, on) =>
            apply(tickTaxItem(typing, items, { ...line, code }, { lineId, on }, currency))
          }
        />
      )}
      <DeleteCharge
        onDelete={() => {
          onChange(removeTaxLine(items, code, currency));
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
function FieldCharge(props: ChargeSheetPart & { field: ExtraField }) {
  const { items, onChange } = props.ctx;
  const { field } = props;
  const key = field === 'tip' ? 'tipSplit' : 'discountSplit';
  return (
    <ValueCharge
      {...props}
      amount={items[field]}
      setAmount={(text) => onChange({ ...items, [field]: text })}
      split={items[key] ?? defaultServiceSplit()}
      onSplit={(split) => onChange({ ...items, [key]: split })}
      onDelete={() => onChange({ ...items, [field]: '' })}
    />
  );
}

/** A fee (delivery, service charge): its own name, amount, rate of the items' value, and split. */
function FeeCharge(props: ChargeSheetPart & { fee: FeeDraft }) {
  const { items, onChange } = props.ctx;
  const { fee } = props;
  return (
    <ValueCharge
      {...props}
      amount={fee.amount}
      setAmount={(amount) => onChange(setFee(items, fee.id, { amount }))}
      name={{ text: fee.name, onChange: (name) => onChange(setFee(items, fee.id, { name })) }}
      split={fee.split}
      onSplit={(split) => onChange(setFee(items, fee.id, { split }))}
      onDelete={() => onChange(removeFee(items, fee.id))}
    />
  );
}

/** The hero, the Details card (rate and split) and Delete charge of a fee, tip or discount. */
function ValueCharge(
  props: ChargeSheetPart & {
    amount: string;
    setAmount: (text: string) => void;
    name?: { text: string; onChange: (text: string) => void };
    split: ServiceSplit;
    onSplit: (split: ServiceSplit) => void;
    onDelete: () => void;
  },
) {
  const { items, currency, members, meId, tones } = props.ctx;
  const uid = useId();
  const setRateText = (rate: string) => props.onTyping({ ...props.typing, rate });
  return (
    <>
      <ChargeHero
        label={props.label}
        amount={props.amount}
        currency={currency}
        name={props.name}
        onAmount={(text) => {
          props.setAmount(text);
          const rate = rateForAmount(items, currency, text);
          if (rate !== null) setRateText(rate);
        }}
      />
      <Card id={`${uid}-details`} title={t.sheets.item.details}>
        <Rows>
          <TextRow
            id={`${uid}-rate`}
            label={c().rateLabel}
            value={props.typing.rate}
            placeholder="—"
            inputMode="decimal"
            error={null}
            onChange={(text) => {
              setRateText(text);
              const amount = amountForRate(items, currency, text);
              if (amount !== null) props.setAmount(amount);
            }}
          />
          <SplitChoice
            members={members}
            meId={meId}
            tones={tones}
            split={props.split}
            onSplit={props.onSplit}
          />
        </Rows>
      </Card>
      <DeleteCharge
        onDelete={() => {
          props.onDelete();
          props.onClose();
        }}
      />
    </>
  );
}

/** By item value | Equally | One person, then a row per person for One person. */
function SplitChoice(props: {
  members: readonly MemberOption[];
  meId: string;
  tones: ReadonlyMap<string, number>;
  split: ServiceSplit;
  onSplit: (split: ServiceSplit) => void;
}) {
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
