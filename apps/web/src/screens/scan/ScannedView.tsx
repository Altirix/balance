import { useMemo, useState } from 'react';
import { DemoRefusal, useIsDemoGroup } from '../../features/demo';
import { evaluateExpense } from '../../features/expenses/form';
import { amountToInputText } from '../../components/money';
import { newItemLine } from '../../features/expenses/split';
import type { ScanHandOff } from '../../features/scan/hand-off';
import { appliedOf, photosInMemory } from '../../features/scan/results';
import { scanFlags } from '../../features/scan/flags';
import type { ReviewState } from '../../features/scan/review';
import { scanKeepSummary } from '../../features/scan/save';
import { t } from '../../i18n';
import { KeepNotices, ScanChecks } from './ScanChecks';
import { ScannedReceipt } from './ScannedReceipt';
import { ScannedSheets } from './ScannedSheets';
import { ScanReceiptCard } from './ScanReceiptCard';
import {
  compareOffered,
  type ReviewPictures,
  type ScanFlowState,
  useScanScreen,
} from './scan-screen';
import { lineSlots, viewerLinesOf } from './scanned-lines';
import { totalCheckOf } from './TotalCheck';
import { DeskFrame, useDesk } from './ScanDesk';
import type { usePhotoThumbs } from './usePhotoThumbs';

/** Scanned receipt (boards ScanItemsList, ScanItemsClear): the items, edited in place. */
export function ScannedView({
  review,
  pictures,
  thumbs,
}: {
  review: ReviewState;
  pictures: ReviewPictures | null;
  thumbs: ReturnType<typeof usePhotoThumbs>;
}) {
  const { ctx, flow } = useScanScreen();
  const { session, snapshot } = flow;
  const form = snapshot.form;
  const { firstNew, openId, setOpenId } = useOpenId(form);
  const [viewerAt, setViewerAt] = useState<number | null>(null);
  const [clearing, setClearing] = useState(false);
  const demo = useIsDemoGroup();
  const groupMemberIds = useMemo(() => Object.keys(ctx.state.members), [ctx.state.members]);
  const desk = useDesk(openId);
  if (form === null) return null;
  const { currency } = form;
  const items = form.draft.split.items;
  const receiptTotal = evaluateExpense(form.draft, { currency, groupMemberIds }).split.receiptTotal;
  const flags = scanFlags(form, review, appliedOf(snapshot.compare), receiptTotal);
  const lines = viewerLinesOf(items.lines, form.lineKeys, review);
  const foundLine = lines.find((line) => line.key === desk.foundId);
  const slots = lineSlots({
    form,
    review,
    flags,
    pictures,
    session,
    receiptTotal,
    setOpenId,
    desk,
  });
  const inMemory = photosInMemory(snapshot.list.photos, snapshot.photo).length > 0;
  const toward = review.source === 'device' ? 'server' : 'device';
  const offered = compareOffered(review, flow.reader.limits !== null);
  const viewer = pictures?.viewer ?? null;
  const keep = scanKeepSummary(form, review, {
    save: demo ? null : (pictures?.save ?? null),
    originals: demo ? [] : (pictures?.originals ?? []),
  });
  const fold = desk.wide && openId !== null;
  const totalCheck = totalCheckOf({ form, receiptTotal, session, flags, review, fold, setOpenId });

  return (
    <>
      <DeskFrame
        desk={desk}
        openId={openId}
        side={desk.wide ? totalCheck : undefined}
        pane={
          viewer === null || viewer.kind === 'server'
            ? null
            : {
                ...viewer,
                lines,
                onLine: setOpenId,
                onOpen: () => setViewerAt(foundLine?.page ?? 0),
              }
        }
      >
        <ScannedReceipt
          items={items}
          currency={currency}
          receiptTotal={receiptTotal}
          printedTotal={form.printedTotal}
          receipt={
            <ScanReceiptCard
              form={form}
              review={review}
              pictures={demo ? null : pictures}
              thumbs={thumbs}
              openViewer={() => setViewerAt(foundLine?.page ?? 0)}
              compare={offered && inMemory ? { toward, onStart: session.startCompare } : undefined}
            />
          }
          checks={
            <>
              {demo ? (
                <DemoRefusal reason={t.demo.refused.pictures} />
              ) : (
                <KeepNotices keep={keep} />
              )}
              <ScanChecks
                checks={flags.checks}
                state={review}
                flow={flow}
                compareByPick={offered && !inMemory ? toward : null}
              />
            </>
          }
          totalCheck={desk.wide ? undefined : totalCheck}
          {...slots}
          openId={openId}
          firstNew={firstNew}
          onOpen={setOpenId}
          onClear={() => setClearing(true)}
          onUse={() => applyTheseItems(session, receiptTotal, currency)}
          desk={desk.desk}
          hoverId={desk.hoverId}
          search={desk.search}
        />
      </DeskFrame>
      <ScannedSheets
        viewer={viewer}
        viewerAt={viewerAt}
        setViewerAt={setViewerAt}
        lines={lines}
        foundKey={desk.foundId}
        clearing={clearing ? { count: items.lines.length, total: receiptTotal, currency } : null}
        setClearing={setClearing}
        setOpenId={setOpenId}
      />
    </>
  );
}

/** The form's amount becomes what the items add up to now, then the form opens. */
function applyTheseItems(
  session: ScanFlowState['session'],
  receiptTotal: number | null,
  currency: string,
): void {
  if (receiptTotal !== null) {
    const amount = amountToInputText(receiptTotal, currency);
    session.editDraft((d) => ({ ...d, amount }));
  }
  session.toForm();
}

/** A receipt typed by hand starts on a new item, to type it in. */
function useOpenId(form: ScanHandOff | null) {
  const [firstNew] = useState(() =>
    (form?.draft.split.items.lines.length ?? 0) === 0 ? newItemLine() : null,
  );
  const [openId, setOpenId] = useState<string | null>(firstNew?.id ?? null);
  return { firstNew, openId, setOpenId };
}
