import type { ServiceSplit } from '@balance/schema';
import { useEffect, useId, useRef, useState } from 'react';
import { PlusIcon } from '../../components/icons';
import { amountToInputText } from '../../features/expenses/format';
import {
  canAddFee,
  canAddGroup,
  extraAmount,
  feeAmounts,
  rateOf,
  taxBase,
  taxLines,
  type ExtraField,
  type TaxLine,
} from '../../features/expenses/item-extras';
import type { MemberOption } from '../../features/expenses/members';
import type { FeeDraft, ItemsDraft } from '../../features/expenses/split-draft';
import { t } from '../../i18n';
import { ChargeSheet, itemsValue, type ChargeOf } from './ChargeSheet';
import '../../styles/items-extras.css';

/*
 * The rows under the items of Assign items (boards ScanManualTax, ScanManualExtras,
 * ScanManualCharges): each tax line, each fee, the discount and the tip, as grey rows
 * that open in place. "Add tax, tip or charge" opens a menu of what can be added.
 */

/** Which row is open: `tax:all`, `tax:<code>`, `fee:<id>`, or an extra field. */
export type ExtraKey = `tax:${string}` | `fee:${string}` | ExtraField;

export function feeKey(id: string): ExtraKey {
  return `fee:${id}`;
}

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

/** Tax lines, fees, discount, tip: shown when they have an amount or are open. */
export function ExtraRows(props: ExtrasProps) {
  const { items, currency, open } = props;
  const lines = taxLines(items, currency);
  if (open === ALL_TAX && !lines.some((l) => l.code === null)) {
    lines.push({ code: null, amount: 0, rate: null });
  }
  const feeAmount = new Map(feeAmounts(items, currency).map(({ fee, amount }) => [fee.id, amount]));
  const fees = (items.fees ?? []).filter((fee) => feeAmount.has(fee.id) || feeKey(fee.id) === open);
  const fields = (['discount', 'tip'] as const).filter(
    (f) => f === open || extraAmount(items, f, currency) > 0,
  );
  const openTax = lines.find((l) => taxKey(l.code) === open);
  const openFee = fees.find((fee) => feeKey(fee.id) === open);
  const openField = fields.find((f) => f === open);
  const charge: ChargeOf | null =
    openTax !== undefined
      ? { tax: openTax }
      : openFee !== undefined
        ? { fee: openFee.id }
        : openField !== undefined
          ? { field: openField }
          : null;
  return (
    <>
      {lines.map((line) => (
        <ClosedRow
          key={taxKey(line.code)}
          label={c().extras.tax}
          sub={taxSub(items, line, currency)}
          amount={amountToInputText(line.amount, currency)}
          onOpen={() => props.onOpen(taxKey(line.code))}
        />
      ))}
      {fees.map((fee) => (
        <ClosedRow
          key={fee.id}
          label={fee.name.trim() || c().unnamedFee}
          sub={feeSub(props, fee, feeAmount.get(fee.id) ?? 0)}
          amount={amountToInputText(feeAmount.get(fee.id) ?? 0, currency)}
          onOpen={() => props.onOpen(feeKey(fee.id))}
        />
      ))}
      {fields.map((field) => (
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
      {charge === null ? null : (
        <ChargeSheet
          key={open}
          charge={charge}
          items={items}
          currency={currency}
          members={props.members}
          meId={props.meId}
          tones={props.tones}
          onMove={(code, next) => props.onOpen(taxKey(code), next)}
          onChange={props.onChange}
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

/** What "Add tax, tip or charge" can add: `service` adds a fee. */
export type ExtraKind = 'tax' | 'service' | ExtraField;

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
