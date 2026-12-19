import { useLocation } from '../../app/router';
import { useIsDemoGroup } from '../../features/demo';
import type { ScanHandOff } from '../../features/scan/hand-off';
import type { ReviewState } from '../../features/scan/review';
import { keepScanPictures, scanKeepSummary } from '../../features/scan/save';
import { ScanExpenseForm } from '../expenses/ExpenseForm';
import type { ReviewPictures } from './scan-flow';
import { useScanScreen } from './scan-screen';
import { linePeek, scanDesk } from './scanned-lines';
import { ScanFormDesk } from './ScanFormDesk';
import { ScanKeptTiles } from './ScanKeptTiles';

interface ScanFormStepProps {
  review: ReviewState;
  form: ScanHandOff;
  pictures: ReviewPictures | null;
}

/**
 * Add expense after "Use these items" (board ScanItemsForm). The scan keeps the form, so Back to
 * the Scanned receipt and a reload keep its edits; the save keeps the pictures and ends the scan.
 */
export function ScanFormStep({ review, form, pictures }: ScanFormStepProps) {
  const { ctx, flow } = useScanScreen();
  const { session } = flow;
  const location = useLocation();
  const demo = useIsDemoGroup();
  const { state } = location;
  const parkedKey =
    typeof state === 'object' && state !== null && 'parkedKey' in state
      ? state.parkedKey
      : undefined;
  const kept = keptOf(form, review, demo ? null : pictures);
  const desk = scanDesk(form, review, pictures);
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
        desk,
        kept:
          kept === undefined || kept.count === 0
            ? undefined
            : {
                count: kept.count,
                tiles: <ScanKeptTiles {...kept} onOpen={session.backToReview} />,
              },
        frame: (children, lines, onLine) => (
          <ScanFormDesk desk={desk} lines={lines} onLine={onLine}>
            {children}
          </ScanFormDesk>
        ),
      }}
    />
  );
}

/** How many receipt pictures the save keeps, and the first one to show. */
function keptOf(form: ScanHandOff, review: ReviewState, pictures: ReviewPictures | null) {
  if (pictures === null) return undefined;
  const summary = scanKeepSummary(form, review, {
    save: pictures.save,
    originals: pictures.originals,
  });
  const first = pictures.viewer?.photos[0];
  const picture =
    summary.strips > 0
      ? (first?.processed?.picture.image ?? null)
      : (pictures.originals[0] ?? null);
  return { count: summary.strips + summary.originals, picture };
}
