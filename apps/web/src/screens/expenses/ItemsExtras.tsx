import { useEffect, useId, useRef, useState } from 'react';
import type { ServiceSplitMode } from '@balance/schema';
import { MemberAvatar } from '../../components/MemberAvatar';
import { CheckIcon, PlusIcon } from '../../components/icons';
import { currencySymbol } from '../../features/currency/format';
import { amountToInputText } from '../../features/expenses/format';
import {
  amountAtRate,
  canAddGroup,
  cleanRate,
  extraAmount,
  rateOf,
  setTaxLine,
  taxBase,
  taxLines,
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
import type { ItemsDraft } from '../../features/expenses/split-draft';
import { t } from '../../i18n';
import '../../styles/items-extras.css';

/*
 * The rows under the items of Assign items (boards ScanManualTax, ScanManualExtras,
 * ScanManualCharges): each tax line, the service charge, the discount and the tip, as grey rows
 * that open in place. "Add tax, tip or charge" opens a menu of what can be added.
 */

/** Which row is open: `tax:all`, `tax:<code>`, or an extra field. */
export type ExtraKey = `tax:${string}` | ExtraField;

export const ALL_TAX: ExtraKey = 'tax:all';

export function taxKey(code: string | null): ExtraKey {
  return code === null ? ALL_TAX : `tax:${code}`;
}

interface ExtrasProps {
  items: ItemsDraft;
  currency: string;
  members: readonly MemberOption[];
  meId: string;
  tones: ReadonlyMap<string, number>;
  open: ExtraKey | null;
  /** Open a row; `from` is the items to keep when they changed with it. */
  onOpen: (key: ExtraKey | null, from?: ItemsDraft) => void;
  onChange: (items: ItemsDraft) => void;
}

const c = () => t.sheets.items;

function minor(text: string, currency: string): number | null {
  const parsed = parseAmountText(text, currency, { allowZero: true, emptyIsZero: true });
  return parsed.ok ? parsed.amount : null;
}

/** The value of the items: what a percent of the service charge is taken of. */
function itemsValue(items: ItemsDraft, currency: string): number {
  return items.lines.reduce((sum, l) => sum + Math.max(0, minor(l.price, currency) ?? 0), 0);
}

/** Tax lines, service charge, discount, tip: shown when they have an amount or are open. */
export function ExtraRows(props: ExtrasProps) {
  const { items, currency, open } = props;
  const lines = taxLines(items, currency);
  if (open === ALL_TAX && !lines.some((l) => l.code === null)) {
    lines.push({ code: null, amount: 0, rate: null });
  }
  const fields = (['service', 'discount', 'tip'] as const).filter(
    (f) => f === open || extraAmount(items, f, currency) > 0,
  );
  return (
    <>
      {lines.map((line) =>
        taxKey(line.code) === open ? (
          <TaxEditor key={open} {...props} line={line} />
        ) : (
          <ClosedRow
            key={taxKey(line.code)}
            label={c().extras.tax}
            sub={taxSub(items, line, currency)}
            amount={amountToInputText(line.amount, currency)}
            onOpen={() => props.onOpen(taxKey(line.code))}
          />
        ),
      )}
      {fields.map((field) =>
        field === open ? (
          <FieldEditor key={field} {...props} field={field} />
        ) : (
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
        ),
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

function fieldSub(props: ExtrasProps, field: ExtraField): string {
  if (field === 'discount') return c().discountByValue;
  if (field === 'tip') return c().byValue;
  const split = props.items.serviceSplit ?? defaultServiceSplit();
  if (split.mode === 'equal') return c().serviceEqual;
  if (split.mode === 'member') {
    const name = props.members.find((m) => m.id === split.member_id)?.name ?? '?';
    return c().serviceTo(split.member_id === props.meId ? c().you : name);
  }
  return c().byValue;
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

/** A rate field ("23 %") and an amount field ("€ 1.59"); typing one fills in the other. */
function RateAndAmount(props: {
  label: string;
  rate: string | null;
  amount: string;
  currency: string;
  onRate?: (text: string) => void;
  onAmount: (text: string) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div className="items-extra__fields">
      {props.onRate === undefined || props.rate === null ? null : (
        <label className="items-extra__field items-extra__field--rate">
          <input
            aria-label={c().rate(props.label)}
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            value={props.rate}
            onChange={(e) => props.onRate?.(e.target.value)}
          />
          <span aria-hidden="true">%</span>
        </label>
      )}
      <label className="items-extra__field">
        <span aria-hidden="true">{currencySymbol(props.currency)}</span>
        <input
          ref={ref}
          aria-label={c().amount(props.label)}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.00"
          value={props.amount}
          onChange={(e) => props.onAmount(e.target.value)}
        />
      </label>
    </div>
  );
}

/** An open tax line: rate and amount, then "Applies to" All items | Some items (board ScanManualTax). */
function TaxEditor(props: ExtrasProps & { line: TaxLine }) {
  const { items, currency, line } = props;
  const code = line.code;
  const base = taxBase(items, code, currency);
  const [amountText, setAmountText] = useState(() =>
    line.amount === 0 ? '' : amountToInputText(line.amount, currency),
  );
  const [rateText, setRateText] = useState(() => line.rate ?? rateOf(base, line.amount) ?? '');
  // The rate leads once typed: ticking an item works the amount out again.
  const [rateLeads, setRateLeads] = useState(line.rate !== null);
  const storedRate = (text: string) => (code === null ? null : cleanRate(text));

  const onRate = (text: string) => {
    setRateText(text);
    setRateLeads(true);
    const amount = amountAtRate(base, text);
    if (amount === null) return;
    setAmountText(amount === 0 ? '' : amountToInputText(amount, currency));
    props.onChange(setTaxLine(items, code, amount, storedRate(text), currency));
  };
  const onAmount = (text: string) => {
    setAmountText(text);
    setRateLeads(false);
    const amount = minor(text, currency);
    if (amount === null) return;
    setRateText(rateOf(base, amount) ?? '');
    props.onChange(setTaxLine(items, code, amount, null, currency));
  };
  const onTick = (lineId: string, on: boolean) => {
    if (code === null) return;
    let next = tickItem(items, code, lineId, on);
    const newBase = taxBase(next, code, currency);
    const amount = rateLeads ? amountAtRate(newBase, rateText) : null;
    if (amount !== null) {
      next = setTaxLine(next, code, amount, storedRate(rateText), currency);
      setAmountText(amount === 0 ? '' : amountToInputText(amount, currency));
    } else {
      setRateText(rateOf(newBase, line.amount) ?? '');
    }
    props.onChange(next);
  };
  const onApplies = (some: boolean) => {
    if (some === (code !== null)) return;
    if (some) {
      const made = toSomeItems(items, currency);
      props.onOpen(taxKey(made.code), made.items);
    } else if (code !== null) {
      props.onOpen(ALL_TAX, toAllItems(items, code, currency));
    }
  };
  return (
    <li className="items-extra items-extra--open">
      <div className="items-extra__top">
        <span className="items-extra__label">{c().extras.tax}</span>
        <RateAndAmount
          label={c().extras.tax}
          rate={rateText}
          amount={amountText}
          currency={currency}
          onRate={onRate}
          onAmount={onAmount}
        />
      </div>
      <AppliesTo
        some={code !== null}
        canSplit={code !== null || canAddGroup(items)}
        onChange={onApplies}
      />
      {code === null ? null : (
        <ul className="items-extra__ticks">
          {items.lines.map((l) => (
            <li key={l.id}>
              <label className="items-extra__tick">
                <input
                  type="checkbox"
                  checked={l.taxCode === code}
                  onChange={(e) => onTick(l.id, e.target.checked)}
                />
                <span className="items-extra__box" aria-hidden="true">
                  <CheckIcon className="icon" />
                </span>
                {l.name}
              </label>
            </li>
          ))}
        </ul>
      )}
      <p className="items-extra__hint">{code === null ? c().taxHintAll : c().taxHint}</p>
    </li>
  );
}

/** "Applies to": All items | Some items. */
function AppliesTo(props: { some: boolean; canSplit: boolean; onChange: (some: boolean) => void }) {
  const id = useId();
  return (
    <div className="items-extra__choice">
      <span id={id} className="items-extra__choice-label">
        {c().appliesTo}
      </span>
      <div role="group" aria-labelledby={id} className="items-extra__segments">
        <button type="button" aria-pressed={!props.some} onClick={() => props.onChange(false)}>
          {c().allItems}
        </button>
        <button
          type="button"
          aria-pressed={props.some}
          disabled={!props.canSplit}
          onClick={() => props.onChange(true)}
        >
          {c().someItems}
        </button>
      </div>
    </div>
  );
}

/** An open tip, service charge or discount (board ScanManualCharges). */
function FieldEditor(props: ExtrasProps & { field: ExtraField }) {
  const { items, currency, field } = props;
  const label = c().extras[field];
  const value = itemsValue(items, currency);
  const [rateText, setRateText] = useState(
    () => rateOf(value, extraAmount(items, field, currency)) ?? '',
  );
  const onAmount = (text: string) => {
    props.onChange({ ...items, [field]: text });
    const amount = minor(text, currency);
    if (amount !== null) setRateText(amount === 0 ? '' : (rateOf(value, amount) ?? ''));
  };
  const onRate = (text: string) => {
    setRateText(text);
    const amount = amountAtRate(value, text);
    if (amount !== null) {
      props.onChange({
        ...items,
        [field]: amount === 0 ? '' : amountToInputText(amount, currency),
      });
    }
  };
  return (
    <li className="items-extra items-extra--open">
      <div className="items-extra__top">
        <span className="items-extra__label">{label}</span>
        <RateAndAmount
          label={label}
          rate={field === 'service' ? rateText : null}
          amount={items[field] ?? ''}
          currency={currency}
          onRate={field === 'service' ? onRate : undefined}
          onAmount={onAmount}
        />
      </div>
      {field === 'service' ? (
        <ServiceSplitChoice {...props} />
      ) : (
        <p className="items-extra__hint">{c().extraHint}</p>
      )}
    </li>
  );
}

/** "Split it": By item value | Equally | One person, then a chip per person for One person. */
function ServiceSplitChoice(props: ExtrasProps) {
  const { items, members, meId } = props;
  const id = useId();
  const split = items.serviceSplit ?? defaultServiceSplit();
  const fallback = members.some((m) => m.id === meId) ? meId : (members[0]?.id ?? meId);
  const choose = (mode: ServiceSplitMode) =>
    props.onChange({ ...items, serviceSplit: chooseServiceMode(split, mode, fallback) });
  const withItems = new Set(items.lines.flatMap((l) => l.assignees)).size;
  const payer = split.mode === 'member' ? split.member_id : null;
  const payerName = payer === meId ? c().you : (members.find((m) => m.id === payer)?.name ?? '?');
  const hints = c().serviceHints;
  return (
    <>
      <div className="items-extra__choice">
        <span id={id} className="items-extra__choice-label">
          {c().splitIt}
        </span>
        <div role="group" aria-labelledby={id} className="items-extra__segments">
          {SERVICE_SPLIT_MODES.map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={split.mode === mode}
              onClick={() => choose(mode)}
            >
              {c().serviceModes[mode]}
            </button>
          ))}
        </div>
      </div>
      {payer === null ? null : (
        <div role="group" aria-label={c().servicePerson} className="items-extra__people">
          {members.map((m) => (
            <button
              key={m.id}
              type="button"
              className="items-view__person"
              aria-pressed={m.id === payer}
              onClick={() => props.onChange({ ...items, serviceSplit: chooseServiceMember(m.id) })}
            >
              <MemberAvatar name={m.name} index={props.tones.get(m.id) ?? 0} />
              {m.id === meId ? c().you : m.name}
            </button>
          ))}
        </div>
      )}
      <p className="items-extra__hint">
        {split.mode === 'proportional'
          ? hints.proportional
          : split.mode === 'equal'
            ? hints.equal(withItems)
            : hints.member(payerName)}
      </p>
    </>
  );
}

/** What "Add tax, tip or charge" can add. */
export type ExtraKind = 'tax' | ExtraField;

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
      if (
        e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)
      ) {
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
  const added = (kind: ExtraKind) =>
    kind === 'tax' ? !canAddGroup(props.items) : extraAmount(props.items, kind, props.currency) > 0;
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
