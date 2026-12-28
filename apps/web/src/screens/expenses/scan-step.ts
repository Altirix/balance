import type { ReactNode } from 'react';
import type { ExpenseCreatedPayload } from '@balance/schema';
import type { ExpenseDraft } from '../../features/expenses/form';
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
  /** Back to the Scanned receipt, also to give out its items. */
  onBack: () => void;
  /** The pictures the save keeps with the expense, named in the payload. */
  keep: (payload: ExpenseCreatedPayload) => Promise<KeptPictures>;
  /** After the save: the scan ends. */
  onSaved: () => void;
  /** The receipt pictures the save will keep, as tiles shown first under Photos. */
  kept?: { count: number; tiles: ReactNode } | undefined;
  /** The form in the scan's frame: on a wide window, beside the receipt (ScanItemsDeskForm). */
  frame: (form: ReactNode) => ReactNode;
}
