import { type ReactNode, useMemo, useState } from 'react';
import { DemoRefusal, useIsDemoGroup } from '../../features/demo';
import {
  evaluateExpense,
  itemMembers,
  withItemsDone,
  withScannedItems,
} from '../../features/expenses/form';
import { formatAmount } from '../../components/money';
import { HeaderDelete } from '../../components/HeaderButton';
import { PageHeader } from '../../components/PageHeader';
import { type ItemsOpen, newItemLine } from '../../features/expenses/split';
import { livePresets } from '../../features/presets';
import type { ScanHandOff } from '../../features/scan/hand-off';
import { namesToAsk, withAskedNames } from '../../features/scan/names';
import { appliedOf } from '../../features/scan/results';
import { scanFlags, type ScanFlags } from '../../features/scan/flags';
import type { ReviewState } from '../../features/scan/review';
import { scanKeepSummary } from '../../features/scan/save';
import { t } from '../../i18n';
import { ItemsCount, ItemsView, useItemsState } from '../expenses/ItemsView';
import { AskNames } from '../item-names/AskNames';
import { KeepNotices, ScanChecks } from './ScanChecks';
import { ScannedSheets } from './ScannedSheets';
import { ScanReceiptCard } from './ScanReceiptCard';
import { compareWays, focusTitle, paneOf, type ReviewPictures, useScanScreen } from './scan-screen';
import { lineSlots, viewerLinesOf } from './scanned-lines';
import { totalCheckOf } from './TotalCheck';
import { DeskFrame } from './ScanDesk';
import type { usePhotoThumbs } from './usePhotoThumbs';

interface ScannedViewProps {
  review: ReviewState;
  pictures: ReviewPictures | null;
  thumbs: ReturnType<typeof usePhotoThumbs>;
}

export function ScannedView(props: ScannedViewProps) {
  const { form } = useScanScreen().flow.snapshot;
  return form === null ? null : <ScannedItems {...props} form={form} />;
}

/**
 * Scanned receipt (boards ScanItemsList, ScanItemsClear): the items screen with what the reader
 * found: each line's flags and places, the Receipt card, the checks, and "Use these items" into the
 * form.
 */
function ScannedItems({
  review,
  pictures,
  thumbs,
  form,
}: ScannedViewProps & { form: ScanHandOff }) {
  const { ctx, flow } = useScanScreen();
  const { session, snapshot } = flow;
  const { currency, draft } = form;
  const { items } = draft.split;
  const state = useItemsState(useFirstOpen(form), true);
  const { desk, openId } = state;
  const setOpenId = (id: string | null) => state.setOpen(id === null ? null : { line: id });
  const [viewerAt, setViewerAt] = useState<number | null>(null);
  const [clearing, setClearing] = useState(false);
  // The demo group keeps no pictures.
  const kept = useIsDemoGroup() ? null : pictures;
  const groupMemberIds = useMemo(() => Object.keys(ctx.state.members), [ctx.state.members]);
  // The scan may be saved before every item has someone.
  const evaluation = evaluateExpense(draft, { currency, groupMemberIds, openReceipt: true }).split;
  const { receiptTotal } = evaluation;
  const flags = scanFlags(form, review, appliedOf(snapshot.compare), receiptTotal);
  const lines = viewerLinesOf(items.lines, form.lineKeys, review);
  const openViewer = () => setViewerAt(lines.find((l) => l.key === desk.foundId)?.page ?? 0);
  const { placesOf, scanned } = lineSlots({
    form,
    review,
    flags,
    pictures,
    session,
    receiptTotal,
    setOpenId,
    desk,
  });
  const compare = compareWays(flow, review);
  const pane = paneOf(pictures, lines, setOpenId);
  const fold = desk.wide && openId !== null;
  const totalCheck = totalCheckOf({ form, receiptTotal, session, flags, review, fold, setOpenId });

  return (
    <>
      <DeskFrame
        desk={desk}
        openId={openId}
        side={desk.wide ? totalCheck : undefined}
        pane={pane === null ? null : { ...pane, onOpen: openViewer }}
      >
        <ItemsView
          state={state}
          items={items}
          members={itemMembers(ctx.state, draft)}
          tones={ctx.tones}
          meId={ctx.memberId}
          evaluation={evaluation}
          total={null}
          currency={currency}
          presets={livePresets(ctx.state)}
          onChange={(next) => session.editDraft((d) => withScannedItems(d, next))}
          placesOf={placesOf}
          scanned={{
            ...scanned,
            names: (
              <AskNames
                groupId={ctx.groupId}
                names={namesToAsk(items)}
                onNamed={(asked, given) =>
                  session.editDraft((d) =>
                    withScannedItems(d, withAskedNames(d.split.items, asked, given)),
                  )
                }
              />
            ),
          }}
          header={<ScannedHeader count={items.lines.length} onClear={() => setClearing(true)} />}
          more={() => (
            <ScanParts
              form={form}
              review={review}
              pictures={kept}
              checks={flags.checks}
              byPick={compare.byPick}
            >
              <ScanReceiptCard
                form={form}
                review={review}
                pictures={kept}
                thumbs={thumbs}
                openViewer={openViewer}
                compare={compare.start}
              />
            </ScanParts>
          )}
          footer={({ receiptSum }) => (
            <UseFooter
              total={receiptSum}
              printedTotal={form.printedTotal}
              currency={currency}
              totalCheck={desk.wide ? null : totalCheck}
              onUse={() => {
                session.editDraft((d) => withItemsDone(d, receiptTotal, currency));
                session.toForm();
              }}
            />
          )}
        />
      </DeskFrame>
      <ScannedSheets
        viewer={pictures?.viewer ?? null}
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

/** The item count, and "Clear all": it throws the whole reading away, as Delete on a payment. */
function ScannedHeader({ count, onClear }: { count: number; onClear: () => void }) {
  return (
    <PageHeader
      title={t.scan.scanned.title}
      titleRef={focusTitle}
      onBack={useScanScreen().back}
      action={
        <>
          <ItemsCount count={count} />
          <HeaderDelete label={t.scan.scanned.clearAll} onClick={onClear} />
        </>
      }
    />
  );
}

/** What opens with the screen: the item the form went back to, or a new one to type in by hand. */
function useFirstOpen(form: ScanHandOff): ItemsOpen {
  const { firstItem } = useScanScreen();
  const [first] = useState(() => {
    if (form.draft.split.items.lines.length > 0) {
      return firstItem === null ? null : { line: firstItem };
    }
    const line = newItemLine();
    return { line: line.id, draft: line };
  });
  return first;
}

/** Under the charges: the Receipt card, and what the reader could not be sure of. */
function ScanParts(props: {
  form: ScanHandOff;
  review: ReviewState;
  pictures: ReviewPictures | null;
  checks: ScanFlags['checks'];
  byPick: 'device' | 'server' | null;
  children: ReactNode;
}) {
  const { form, review, pictures } = props;
  const { flow } = useScanScreen();
  const keep = scanKeepSummary(form, review, {
    save: pictures?.save ?? null,
    originals: pictures?.originals ?? [],
  });
  return (
    <>
      {props.children}
      {useIsDemoGroup() ? (
        <DemoRefusal reason={t.demo.refused.pictures} />
      ) : (
        <KeepNotices keep={keep} />
      )}
      <ScanChecks checks={props.checks} state={review} flow={flow} compareByPick={props.byPick} />
    </>
  );
}

/** "Items £x · receipt total £y" over "Use these items". */
function UseFooter(props: {
  total: number;
  printedTotal: number | null;
  currency: string;
  /** The red total card, in place of the summary line (board ScanItemsFlags). */
  totalCheck: ReactNode;
  onUse: () => void;
}) {
  const s = t.scan.scanned;
  const money = (amount: number) => formatAmount(amount, props.currency);
  return (
    <div className="form-actions">
      {props.totalCheck ?? (
        <p role="status" className="text-meta form-actions__summary">
          {s.footer} <strong>{money(props.total)}</strong>
          {props.printedTotal === null ? null : (
            <>
              {' · '}
              {s.footerTotal} <strong>{money(props.printedTotal)}</strong>
            </>
          )}
        </p>
      )}
      <button type="button" className="button button--block" onClick={props.onUse}>
        {s.use}
      </button>
    </div>
  );
}
