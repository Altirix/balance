import { useLocation } from '../../app/router';
import { useIsDemoGroup } from '../../features/demo';
import type { ExpenseScreenContext } from '../../features/expenses/state';
import type { ScanHandOff } from '../../features/scan/hand-off';
import type { ReviewState } from '../../features/scan/review';
import { keepScanPictures } from '../../features/scan/save';
import { ScanExpenseForm } from '../expenses/ExpenseForm';
import type { ReviewPictures, ScanFlowState } from './scan-flow';
import { linePeek, scanDesk } from './ScannedView';

interface ScanFormStepProps {
  ctx: ExpenseScreenContext;
  flow: ScanFlowState;
  review: ReviewState;
  form: ScanHandOff;
  pictures: ReviewPictures | null;
}

/**
 * Add expense after "Use these items" (board ScanItemsForm). The scan keeps the form, so Back to
 * the Scanned receipt and a reload keep its edits; the save keeps the pictures and ends the scan.
 */
export function ScanFormStep({ ctx, flow, review, form, pictures }: ScanFormStepProps) {
  const { session } = flow;
  const location = useLocation();
  const demo = useIsDemoGroup();
  const parkedKey = (location.state as { parkedKey?: unknown } | null)?.parkedKey;
  return (
    <ScanExpenseForm
      ctx={ctx}
      scan={{
        draft: form.draft,
        currency: form.currency,
        parkedKey: typeof parkedKey === 'string' ? parkedKey : null,
        onChange: (draft, currency) => session.editForm((f) => ({ ...f, draft, currency })),
        onBack: session.backToReview,
        keep: (payload) =>
          keepScanPictures(payload, form, review, {
            save: demo ? null : (pictures?.save ?? null),
            originals: demo ? [] : (pictures?.originals ?? []),
          }),
        onSaved: session.finish,
        peekOf: linePeek(form, review, pictures),
        desk: scanDesk(form, review, pictures),
      }}
    />
  );
}
