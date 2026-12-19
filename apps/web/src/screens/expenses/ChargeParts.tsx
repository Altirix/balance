import { TrashIcon } from '../../components/icons';
import { currencySymbol } from '../../features/currency/format';
import type { ChargeTyping } from '../../features/expenses/charge-edit';
import type { MemberOption } from '../../features/expenses/members';
import type { ItemsDraft } from '../../features/expenses/split-draft';
import { t } from '../../i18n';

/** What a charge's sheet reads and changes: the items, and who can share the charge. */
export interface ChargeContext {
  items: ItemsDraft;
  currency: string;
  members: readonly MemberOption[];
  meId: string;
  tones: ReadonlyMap<string, number>;
  onChange: (items: ItemsDraft) => void;
}

const c = () => t.sheets.items;

/** The name over the amount typed in place, in the item sheet's hero. */
export function ChargeHero(props: {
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

/** What each kind of charge's part of the sheet is given. */
export interface ChargeSheetPart {
  ctx: ChargeContext;
  /** The text typed in the sheet, which the sheet holds while it is open. */
  typing: ChargeTyping;
  onTyping: (typing: ChargeTyping) => void;
  label: string;
  onClose: () => void;
}

export function DeleteCharge({ onDelete }: { onDelete: () => void }) {
  return (
    <button type="button" className="card-button card-button--danger" onClick={onDelete}>
      <TrashIcon className="icon" />
      {c().deleteCharge}
    </button>
  );
}
