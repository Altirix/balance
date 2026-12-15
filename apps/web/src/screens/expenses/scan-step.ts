import type { ReactNode } from 'react';
import type { ExpenseCreatedPayload } from '@balance/schema';
import type { ItemLineDraft } from '../../features/expenses/split-draft';
import type { ExpenseDraft } from '../../features/expenses/expense-draft';
import type { KeptPictures } from '../../features/scan/save';

/**
 * Add expense as the last step of a scan ("Use these items", board ScanItemsForm). The scan holds
 * the draft, so Back to the Scanned receipt and a reload keep every edit (board ScanItemsKept).
 */
export interface ScanStep {
  draft: ExpenseDraft;
  /** The currency of the receipt. */
  currency: string;
  /** The history entry of the form the scan was opened from, whose typed form is merged in. */
  parkedKey: string | null;
  /** Each change of the form, kept by the scan. */
  onChange: (draft: ExpenseDraft, currency: string) => void;
  /** Back to the Scanned receipt. */
  onBack: () => void;
  /** The pictures the save keeps with the expense, named in the payload. */
  keep: (payload: ExpenseCreatedPayload) => Promise<KeptPictures>;
  /** After the save: the scan ends. */
  onSaved: () => void;
  /** The cut-out of the receipt where a line was read, for its item sheet in Assign items. */
  peekOf: (line: ItemLineDraft) => ReactNode;
}

/**
 * The form opened over a scan. A form that was being typed when Scan was opened keeps its
 * payers and a typed description; the amount, date and items come from the receipt, and the
 * split opens on Items.
 */
export function withScan(typed: ExpenseDraft | null, scan: ExpenseDraft): ExpenseDraft {
  if (typed === null) return scan;
  return {
    ...typed,
    amount: scan.amount === '' ? typed.amount : scan.amount,
    title: typed.title.trim() === '' ? scan.title : typed.title,
    date: scan.date,
    ...(typed.categoryTouched ? {} : { categoryId: scan.categoryId }),
    split: scan.split,
    splitTouched: true,
    presetId: null,
  };
}
