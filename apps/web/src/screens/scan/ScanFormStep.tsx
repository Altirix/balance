import { useLocation } from '../../app/router';
import { useIsDemoGroup } from '../../features/demo';
import type { ScanHandOff } from '../../features/scan/hand-off';
import type { ReviewState } from '../../features/scan/review';
import { keepScanPictures, scanKeepSummary } from '../../features/scan/save';
import { ScanExpenseForm } from '../expenses/ExpenseForm';
import { paneOf, type ReviewPictures, useScanScreen } from './scan-screen';
import { DeskFrame, useDesk } from './ScanDesk';
import { viewerLinesOf } from './scanned-lines';
import { ScanKeptTiles } from './ScanKeptTiles';

interface ScanFormStepProps {
  review: ReviewState;
  form: ScanHandOff;
  pictures: ReviewPictures | null;
}

/** Board ScanItemsForm. The scan keeps the form, so Back and a reload keep its edits. */
export function ScanFormStep({ review, form, pictures }: ScanFormStepProps) {
  const { ctx, flow, toItems } = useScanScreen();
  const { session } = flow;
  const location = useLocation();
  const demo = useIsDemoGroup();
  const { state } = location;
  const parkedKey =
    typeof state === 'object' && state !== null && 'parkedKey' in state
      ? state.parkedKey
      : undefined;
  const kept = keptOf(form, review, demo ? null : pictures);
  const desk = useDesk(null);
  const lines = viewerLinesOf(form.draft.split.items.lines, form.lineKeys, review);
  return (
    <ScanExpenseForm
      ctx={ctx}
      scan={{
        draft: form.draft,
        currency: form.currency,
        parkedKey: typeof parkedKey === 'string' ? parkedKey : null,
        onChange: (draft, currency) => session.editForm((f) => ({ ...f, draft, currency })),
        onBack: () => toItems(null),
        keep: (payload) =>
          keepScanPictures(payload, form, review, {
            save: demo ? null : (pictures?.save ?? null),
            originals: demo ? [] : (pictures?.originals ?? []),
          }),
        onSaved: session.finish,
        kept:
          kept === undefined || kept.count === 0
            ? undefined
            : {
                count: kept.count,
                tiles: <ScanKeptTiles {...kept} onOpen={() => toItems(null)} />,
              },
        // A tap on a read line opens its item on the Scanned receipt.
        frame: (children) => (
          <DeskFrame desk={desk} openId={null} pane={paneOf(pictures, lines, toItems)}>
            {children}
          </DeskFrame>
        ),
      }}
    />
  );
}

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
