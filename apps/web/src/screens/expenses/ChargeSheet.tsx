import { useId, useState } from 'react';
import { BottomSheet } from '../../components/BottomSheet';
import { useModal } from '../../components/useModal';
import { startChargeTyping } from '../../features/expenses/charge-edit';
import type { ChargeOf } from '../../features/expenses/items-view';
import type { ItemsDraft } from '../../features/expenses/split-draft';
import { t } from '../../i18n';
import type { ChargeContext } from './ChargeParts';
import { TaxCharge } from './TaxCharge';
import { FeeCharge, FieldCharge } from './ValueCharge';
import '../../styles/item-sheet.css';

/*
 * One tax, tip, service charge or discount in a sheet over the list (boards ScanItemsChargeTax,
 * ScanItemsChargeSome, ScanItemsChargeFee): its name over the amount typed in place, a Details
 * card (rate, already in the prices, all or some items), the items it is on, how it is split, and
 * Delete charge. Every change is patched at once, so closing the sheet keeps it.
 */

const c = () => t.sheets.items;

export interface ChargeSheetProps {
  charge: ChargeOf;
  /** The items and who can share the charge, as the rows under the items have them. */
  extras: ChargeContext;
  /** "Some items" or "All items" moves the tax to another line: the sheet follows it. */
  onMove: (code: string | null, items: ItemsDraft) => void;
  onClose: () => void;
}

export function ChargeSheet(props: ChargeSheetProps) {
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
