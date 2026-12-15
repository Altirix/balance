import { useMemo, useState, type ReactNode } from 'react';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { TrashIcon } from '../../components/icons';
import { DemoRefusal, useIsDemoGroup } from '../../features/demo';
import { evaluateExpense } from '../../features/expenses/expense-draft';
import { amountToInputText, formatAmount } from '../../features/expenses/format';
import { selectableMembers } from '../../features/expenses/members';
import type { ItemLineDraft, ItemsDraft } from '../../features/expenses/split-draft';
import type { ExpenseScreenContext } from '../../features/expenses/state';
import { combineWith, partsOf, splitAll, splitOff } from '../../features/scan/combine';
import { copyFacts, keepBoth, removeCopy } from '../../features/scan/duplicates';
import {
  addDifferenceLine,
  printedTotalGap,
  itemsSumAsAmount,
  type KeepChoices,
  type ScanHandOff,
} from '../../features/scan/hand-off';
import { appliedOf, photosInMemory } from '../../features/scan/results';
import { addGhost, flagsOfLine, scanFlags, useRead as readInto } from '../../features/scan/flags';
import type { ReviewState } from '../../features/scan/review';
import { scanKeepSummary } from '../../features/scan/save';
import { memberTones } from '../../group/local';
import { t } from '../../i18n';
import { PeekCanvas } from '../receipt-pictures/LinePeek';
import { ReceiptViewer, type ViewerLine } from '../receipt-pictures/ReceiptViewer';
import { GhostRow, ReadsCard, TwiceCard } from './FlagPills';
import { CombineRows, ItemPlaces } from './ItemPlaces';
import { ReceiptCard } from './ReceiptCard';
import { KeepNotices } from './ScanNotices';
import { ScanChecks } from './ScanChecks';
import { ScanPhotosSheet } from './ScanPhotosSheet';
import { ScannedReceipt } from './ScannedReceipt';
import {
  compareOffered,
  peekOf,
  photosOffered,
  type ReviewPictures,
  type ScanFlowState,
} from './scan-flow';
import { TotalCheck } from './TotalCheck';
import type { usePhotoThumbs } from './usePhotoThumbs';

interface ScannedViewProps {
  ctx: ExpenseScreenContext;
  flow: ScanFlowState;
  review: ReviewState;
  pictures: ReviewPictures | null;
  thumbs: ReturnType<typeof usePhotoThumbs>;
  /** Kept by the flow, so the Photos sheet is open again after a change reads the receipt. */
  photosOpen: boolean;
  onPhotosOpen: (open: boolean) => void;
  onBack: () => void;
}

/**
 * The scan's Scanned receipt screen (boards ScanItemsList, ScanItemsClear): the form's items of
 * the reading, edited in place, then handed to Add expense with "Use these items".
 */
export function ScannedView(props: ScannedViewProps) {
  const { ctx, flow, review, pictures, thumbs, photosOpen, onPhotosOpen } = props;
  const { session, snapshot } = flow;
  const form = snapshot.form;
  // A receipt typed by hand starts with its one empty item open, to type it in.
  const [openId, setOpenId] = useState<string | null>(() => blankOnly(form));
  const [viewerOpen, setViewerOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const demo = useIsDemoGroup();
  const members = useMemo(() => selectableMembers(ctx.state), [ctx.state]);
  const tones = useMemo(() => memberTones(ctx.state), [ctx.state]);
  const groupMemberIds = useMemo(() => Object.keys(ctx.state.members), [ctx.state.members]);
  if (form === null) return null;
  const { currency } = form;
  const items = form.draft.split.items;
  const receiptTotal = evaluateExpense(form.draft, { currency, groupMemberIds }).split.receiptTotal;

  const setItems = (next: ItemsDraft) =>
    session.editDraft((d) => ({ ...d, split: { ...d.split, items: next } }));
  const flags = scanFlags(form, review, appliedOf(snapshot.compare), receiptTotal);
  const slots = lineSlots({ form, review, flags, pictures, session, receiptTotal, setOpenId });
  const inMemory = photosInMemory(snapshot.list.photos, snapshot.photo).length > 0;
  const toward = review.source === 'device' ? 'server' : 'device';
  const offered = compareOffered(review, flow.reader.limits !== null);
  const viewer = pictures?.viewer ?? null;
  const keep = scanKeepSummary(form, review, {
    save: demo ? null : (pictures?.save ?? null),
    originals: demo ? [] : (pictures?.originals ?? []),
  });
  const receipt = (
    <ScanReceiptCard
      flow={flow}
      form={form}
      review={review}
      pictures={demo ? null : pictures}
      onPhotos={() => setViewerOpen(true)}
      thumbs={thumbs}
      onPhotoList={() => onPhotosOpen(true)}
      compare={offered && inMemory ? { toward, onStart: session.startCompare } : undefined}
    />
  );

  const gap = printedTotalGap(form, receiptTotal);
  const totalCheck =
    gap.kind === 'even' || receiptTotal === null ? undefined : (
      <TotalCheck
        gap={gap}
        items={receiptTotal}
        printed={form.printedTotal}
        suspect={items.lines.some((l) => slots.flagsOf(l).some((f) => f.reason === 'total'))}
        currency={currency}
        onAddLine={() =>
          session.editForm((f) => addDifferenceLine(f, receiptTotal, t.scan.review.adjustmentName))
        }
        onUseSum={() => session.editForm((f) => itemsSumAsAmount(f, receiptTotal))}
      />
    );
  const checks = (
    <>
      {demo ? <DemoRefusal reason={t.demo.refused.pictures} /> : <KeepNotices keep={keep} />}
      <ScanChecks
        checks={flags.checks}
        state={review}
        flow={flow}
        compareByPick={offered && !inMemory ? toward : null}
      />
    </>
  );

  return (
    <>
      <ScannedReceipt
        items={items}
        currency={currency}
        receiptTotal={receiptTotal}
        printedTotal={form.printedTotal}
        members={members}
        meId={ctx.memberId}
        tones={tones}
        receipt={receipt}
        checks={checks}
        totalCheck={totalCheck}
        flagsOf={slots.flagsOf}
        ghostsAfter={slots.ghostsAfter}
        readsOf={slots.readsOf}
        placesOf={slots.placesOf}
        combineOf={slots.combineOf}
        openId={openId}
        onOpen={setOpenId}
        onBack={props.onBack}
        onChange={setItems}
        onClear={() => setClearing(true)}
        onUse={() => applyTheseItems(session, receiptTotal, currency)}
      />
      {photosOpen ? (
        <ScanPhotosSheet review={review} flow={flow} onClose={() => onPhotosOpen(false)} />
      ) : null}
      {viewerOpen && viewer !== null ? (
        <ReceiptViewer
          photos={viewer.photos}
          placements={viewer.placements}
          lines={viewerLinesOf(items.lines, form.lineKeys, review)}
          kind={viewer.kind}
          onLine={(id) => {
            setViewerOpen(false);
            setOpenId(id);
          }}
          onClose={() => setViewerOpen(false)}
        />
      ) : null}
      {clearing ? (
        <ClearSheet
          count={items.lines.length}
          total={receiptTotal === null ? undefined : formatAmount(receiptTotal, currency)}
          onYes={session.startOver}
          onClose={() => setClearing(false)}
        />
      ) : null}
    </>
  );
}

/** "Use these items": the form's amount becomes what the items add up to now, then the form opens. */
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

/** The id of the one item of a form that has nothing typed yet, or null. */
function blankOnly(form: ScanHandOff | null): string | null {
  const lines = form?.draft.split.items.lines ?? [];
  const [only] = lines;
  return lines.length === 1 && only !== undefined && only.name === '' && only.price === ''
    ? only.id
    : null;
}

/** "Clear the scanned receipt?" (board ScanItemsClear): the items, charges and photos go. */
function ClearSheet(props: {
  count: number;
  total: string | undefined;
  onYes: () => void;
  onClose: () => void;
}) {
  const s = t.scan.scanned;
  return (
    <ConfirmSheet
      title={s.clearTitle}
      closeLabel={s.clearClose}
      name={s.title}
      meta={s.count(props.count)}
      {...(props.total === undefined ? {} : { amount: props.total })}
      yes={s.clearYes}
      yesIcon={<TrashIcon className="icon" />}
      failed={s.clearFailed}
      onYes={() => {
        props.onYes();
        return Promise.resolve();
      }}
      onClose={props.onClose}
    >
      {s.clearBody}
    </ConfirmSheet>
  );
}

/** The items the viewer marks on the photos: each draft line where its review line was read. */
function viewerLinesOf(
  lines: readonly ItemLineDraft[],
  lineKeys: Readonly<Record<string, string>>,
  review: ReviewState,
): ViewerLine[] {
  return lines.flatMap((line) =>
    partsOf(line).flatMap((part) => {
      const key = lineKeys[part.id];
      const position = review.lines.find((l) => l.key === key)?.position;
      if (position === undefined) return [];
      return [
        {
          key: line.id,
          name: line.name.trim(),
          page: position.page,
          box: position.box,
          ...(position.coupon === undefined ? {} : { coupon: position.coupon }),
        },
      ];
    }),
  );
}

/** The Receipt card of the reading: how it was read, the photos, the compare, the keep switches. */
function ScanReceiptCard({
  flow,
  form,
  review,
  pictures,
  onPhotos,
  thumbs,
  onPhotoList,
  compare,
}: {
  flow: ScanFlowState;
  form: ScanHandOff;
  review: ReviewState;
  /** Null in the demo group, which keeps no pictures. */
  pictures: ReviewPictures | null;
  onPhotos: () => void;
  thumbs: ScannedViewProps['thumbs'];
  /** Opens the Photos sheet, offered while the photos can still change. */
  onPhotoList: () => void;
  compare: { toward: 'device' | 'server'; onStart: () => void } | undefined;
}) {
  const save = pictures?.save ?? null;
  const originals = pictures?.originals.length ?? 0;
  const hasStrips = (save?.strips ?? []).some((x) => x !== null);
  const { keep } = form;
  const { snapshot } = flow;
  const photoList = photosOffered(review, flow.reader.serverMax, snapshot.list, snapshot.pieces)
    ? { thumbs: snapshot.list.photos.map((p) => thumbs[p.id] ?? null), onOpen: onPhotoList }
    : undefined;
  const summary = scanKeepSummary(form, review, { save, originals: pictures?.originals ?? [] });
  const set = (change: Partial<KeepChoices>) =>
    flow.session.editForm((f) => ({ ...f, keep: { ...f.keep, ...change } }));
  return (
    <ReceiptCard
      source={!review.scanned ? 'hand' : review.source === 'server' ? 'server' : 'device'}
      hosted={flow.reader.hosted}
      photos={pictures?.viewer?.photos.length ?? 0}
      onPhotos={onPhotos}
      {...(photoList === undefined ? {} : { photoList })}
      {...(compare === undefined ? {} : { compare })}
      {...(!hasStrips && originals === 0
        ? {}
        : {
            keep: {
              on: hasStrips ? keep.keepPicture : keep.keepOriginals,
              hint: hasStrips ? t.pictures.keep.pictureHint : t.scan.review.keepPhotoHint,
              onChange: (on: boolean) =>
                set(
                  hasStrips
                    ? { keepPicture: on, ...(on ? {} : { keepOriginals: false }) }
                    : { keepOriginals: on },
                ),
            },
          })}
      {...(hasStrips && keep.keepPicture
        ? {
            more: {
              whole: keep.keepWhole,
              originals: originals > 0 ? keep.keepOriginals : null,
              cropped: summary.cropped,
              onChange: set,
            },
          }
        : {})}
    />
  );
}

/** The line whose places hold the place `placeId`, after a change: the sheet follows it. */
function lineHolding(items: ItemsDraft, placeId: string): string | null {
  return items.lines.find((l) => partsOf(l).some((p) => p.id === placeId))?.id ?? null;
}

function lineSlots({
  form,
  review,
  flags,
  pictures,
  session,
  receiptTotal,
  setOpenId,
}: {
  form: ScanHandOff;
  review: ReviewState;
  flags: ReturnType<typeof scanFlags>;
  pictures: ReviewPictures | null;
  session: ScanFlowState['session'];
  receiptTotal: number | null;
  setOpenId: (id: string | null) => void;
}) {
  const { currency } = form;
  const items = form.draft.split.items;
  const setItems = (next: ItemsDraft, follow?: string) => {
    session.editDraft((d) => ({ ...d, split: { ...d.split, items: next } }));
    if (follow !== undefined) setOpenId(lineHolding(next, follow));
  };
  const flagsOf = (line: ItemLineDraft) => flagsOfLine(flags, line);
  const ghostsAfter = (afterId: string | null) =>
    flags.ghosts
      .filter((g) => g.afterId === afterId)
      .map((g) => (
        <GhostRow
          key={g.rowId}
          ghost={g}
          currency={currency}
          onAdd={() => session.editForm((f) => addGhost(f, g))}
        />
      ));
  const readsOf = (line: ItemLineDraft) => {
    const twice = flagsOf(line).find((f) => f.reason === 'twice');
    return (
      <>
        {twice === undefined ? null : (
          <TwiceCard
            facts={copyFacts(form, review, twice.run, receiptTotal)}
            currency={currency}
            onRemove={() => {
              // The sheet stays on the line while a place of it is left; it closes when none is.
              const after = removeCopy(form, twice.run).draft.split.items;
              const left = partsOf(line).find((p) => lineHolding(after, p.id) !== null);
              session.editForm((f) => removeCopy(f, twice.run));
              setOpenId(left === undefined ? null : lineHolding(after, left.id));
            }}
            onKeep={() => session.editForm((f) => keepBoth(f, twice.run))}
          />
        )}
        <ReadsCard
          flags={flagsOf(line)}
          currency={currency}
          onUse={(value) => setItems(readInto(items, line.id, value))}
        />
      </>
    );
  };
  const peekOfPlace = linePeek(form, review, pictures);
  const placesOf = (line: ItemLineDraft) => (
    <ItemPlaces
      key={line.id}
      line={line}
      peekOf={peekOfPlace}
      onSplitOff={(place) => {
        const rest = partsOf(line).find((p) => p.id !== place.id);
        setItems(splitOff(items, line.id, place.id, currency), rest?.id);
      }}
      onSplitAll={() => setItems(splitAll(items, line.id), partsOf(line)[0]?.id)}
    />
  );
  const combineOf = (line: ItemLineDraft) => (
    <CombineRows
      line={line}
      lines={items.lines}
      currency={currency}
      onCombine={(other) =>
        setItems(combineWith(items, line.id, other.id, currency), partsOf(line)[0]?.id)
      }
    />
  );
  return { flagsOf, ghostsAfter, readsOf, placesOf, combineOf };
}

/** The cut-out of the receipt where a line was read, for its item sheet; null when unknown. */
export function linePeek(form: ScanHandOff, review: ReviewState, pictures: ReviewPictures | null) {
  return (line: ItemLineDraft): ReactNode => {
    const key = partsOf(line)
      .map((p) => form.lineKeys[p.id])
      .find((k) => k !== undefined);
    const read = key === undefined ? undefined : review.lines.find((l) => l.key === key);
    const target = peekOf(pictures?.strips, read?.position);
    return target === null ? null : <PeekCanvas target={target} />;
  };
}
