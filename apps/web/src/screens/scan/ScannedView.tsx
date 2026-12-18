import { useMemo, useState, type ReactNode } from 'react';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { TrashIcon } from '../../components/icons';
import { DemoRefusal, useIsDemoGroup } from '../../features/demo';
import { evaluateExpense } from '../../features/expenses/expense-draft';
import { amountToInputText, formatAmount } from '../../features/expenses/format';
import { parseAmountText } from '../../features/expenses/money-input';
import { selectableMembers } from '../../features/expenses/members';
import {
  newItemLine,
  type ItemLineDraft,
  type ItemsDraft,
} from '../../features/expenses/split-draft';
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
import {
  addGhost,
  flagsOfLine,
  scanFlags,
  useRead as readInto,
  type ScanFlags,
} from '../../features/scan/flags';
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
import type { ScanDesk } from '../expenses/scan-step';
import { DeskFrame, useDesk } from './ScanDesk';
import { TotalCheck, type TotalSuggestion } from './TotalCheck';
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
  const { firstNew, openId, setOpenId } = useOpenId(form);
  // What the reader sees, open at this photo; null when closed.
  const [viewerAt, setViewerAt] = useState<number | null>(null);
  const [clearing, setClearing] = useState(false);
  const demo = useIsDemoGroup();
  const members = useMemo(() => selectableMembers(ctx.state), [ctx.state]);
  const tones = useMemo(() => memberTones(ctx.state), [ctx.state]);
  const groupMemberIds = useMemo(() => Object.keys(ctx.state.members), [ctx.state.members]);
  const desk = useDesk(openId);
  if (form === null) return null;
  const { currency } = form;
  const items = form.draft.split.items;
  const receiptTotal = evaluateExpense(form.draft, { currency, groupMemberIds }).split.receiptTotal;
  const setItems = (next: ItemsDraft) =>
    session.editDraft((d) => ({ ...d, split: { ...d.split, items: next } }));
  const flags = scanFlags(form, review, appliedOf(snapshot.compare), receiptTotal);
  const lines = viewerLinesOf(items.lines, form.lineKeys, review);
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
  const receipt = (
    <ScanReceiptCard
      flow={flow}
      form={form}
      review={review}
      pictures={demo ? null : pictures}
      onPhotos={() => setViewerAt(0)}
      thumbs={thumbs}
      onPhotoList={() => onPhotosOpen(true)}
      compare={offered && inMemory ? { toward, onStart: session.startCompare } : undefined}
    />
  );
  const fold = desk.wide && openId !== null;
  const totalCheck = footerCheck({ form, receiptTotal, session, flags, review, fold, setOpenId });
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
      <DeskFrame
        desk={desk}
        openId={openId}
        side={desk.wide ? totalCheck : undefined}
        pane={
          viewer === null || viewer.kind === 'server'
            ? null
            : { ...viewer, lines, onLine: setOpenId, onOpen: () => setViewerAt(0) }
        }
      >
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
          totalCheck={desk.wide ? undefined : totalCheck}
          flagsOf={slots.flagsOf}
          ghostsAfter={slots.ghostsAfter}
          readsOf={slots.readsOf}
          placesOf={slots.placesOf}
          combineOf={slots.combineOf}
          openId={openId}
          firstNew={firstNew}
          onOpen={setOpenId}
          onBack={props.onBack}
          onChange={setItems}
          onClear={() => setClearing(true)}
          onUse={() => applyTheseItems(session, receiptTotal, currency)}
          desk={desk.desk}
        />
      </DeskFrame>
      <ScannedSheets
        photos={photosOpen ? { review, flow, onClose: () => onPhotosOpen(false) } : null}
        onEnlarge={viewer === null ? undefined : setViewerAt}
        viewer={viewerAt === null ? null : viewer}
        viewerAt={viewerAt ?? 0}
        lines={lines}
        clearing={clearing ? { count: items.lines.length, total: receiptTotal, currency } : null}
        onLine={(id) => {
          setViewerAt(null);
          onPhotosOpen(false);
          setOpenId(id);
        }}
        onCloseViewer={() => setViewerAt(null)}
        onClear={session.startOver}
        onCloseClear={() => setClearing(false)}
      />
    </>
  );
}

/** The red total card over "Use these items" when the items miss the printed total. */
function footerCheck(p: {
  form: ScanHandOff;
  receiptTotal: number | null;
  session: ScanFlowState['session'];
  fold: boolean;
  setOpenId: (id: string) => void;
  flags: ScanFlags;
  review: ReviewState;
}): ReactNode {
  const { form, receiptTotal, session } = p;
  const gap = printedTotalGap(form, receiptTotal);
  if (gap.kind === 'even' || receiptTotal === null) return undefined;
  // Adds a line for the gap and opens it, so its name and price can be checked.
  const addOpen = (name: string) => {
    let id: string | undefined;
    session.editForm((f) => {
      const next = addDifferenceLine(f, receiptTotal, name);
      id = next.draft.split.items.lines.at(-1)?.id;
      return next;
    });
    if (id !== undefined) p.setOpenId(id);
  };
  return (
    <TotalCheck
      gap={gap}
      items={receiptTotal}
      printed={form.printedTotal}
      suspect={form.draft.split.items.lines.some((l) =>
        flagsOfLine(p.flags, l).some((f) => f.reason === 'total'),
      )}
      currency={form.currency}
      suggestions={gap.kind === 'left' ? suggestionsOf(p, gap.gap, addOpen) : []}
      onAddItem={() => addOpen('')}
      folded={p.fold}
      onAddLine={() =>
        session.editForm((f) => addDifferenceLine(f, receiptTotal, t.scan.review.adjustmentName))
      }
      onUseSum={() => session.editForm((f) => itemsSumAsAmount(f, receiptTotal))}
    />
  );
}

/**
 * What the readers saw but did not list, for the total check to offer with a +: lines only one
 * reader found, at most the missing amount, and lines that looked like items but did not read as
 * one (added at the missing amount, opened to check). Three at most.
 */
function suggestionsOf(
  p: {
    form: ScanHandOff;
    session: ScanFlowState['session'];
    flags: ScanFlags;
    review: ReviewState;
  },
  gap: number,
  addOpen: (name: string) => void,
): TotalSuggestion[] {
  const { form, session } = p;
  const s = t.scan.scanned;
  const found = p.flags.ghosts.flatMap((g) => {
    const price = parseAmountText(g.value.price, form.currency);
    if (!price.ok || price.amount > gap) return [];
    return [
      {
        key: g.rowId,
        name: `${g.value.name} ${formatAmount(price.amount, form.currency)}`,
        note: g.reader === 'server' ? s.flags.onlyServer : s.flags.onlyDevice,
        onAdd: () => session.editForm((f) => addGhost(f, g)),
      },
    ];
  });
  // A line one reader found is the same line the other saw but could not read: offer it once.
  const seen = (text: string) =>
    p.flags.ghosts.some((g) => text.toLowerCase().includes(g.value.name.toLowerCase()));
  const unread = p.review.unreadLines
    .filter((text) => !seen(text))
    .map((text, i) => ({
      key: `unread${i}`,
      name: text,
      note: s.totalCheck.unread,
      onAdd: () => addOpen(text),
    }));
  return [...found, ...unread].slice(0, 3);
}

/** What the reader sees (a tap on the receipt or a photo) and the "Clear all" ask, when open. */
function ScannedSheets(props: {
  /** The Photos sheet, when open. */
  photos: { review: ReviewState; flow: ScanFlowState; onClose: () => void } | null;
  onEnlarge: ((index: number) => void) | undefined;
  viewer: ReviewPictures['viewer'] | null;
  viewerAt: number;
  lines: ViewerLine[];
  clearing: { count: number; total: number | null; currency: string } | null;
  onLine: (id: string) => void;
  onCloseViewer: () => void;
  onClear: () => void;
  onCloseClear: () => void;
}) {
  const { viewer, clearing } = props;
  return (
    <>
      {props.photos === null ? null : (
        <ScanPhotosSheet {...props.photos} onEnlarge={props.onEnlarge} />
      )}
      {viewer == null ? null : (
        <ReceiptViewer
          photos={viewer.photos}
          placements={viewer.placements}
          lines={props.lines}
          kind={viewer.kind}
          initialIndex={props.viewerAt}
          onLine={props.onLine}
          onClose={props.onCloseViewer}
        />
      )}
      {clearing === null ? null : (
        <ClearSheet
          count={clearing.count}
          total={
            clearing.total === null ? undefined : formatAmount(clearing.total, clearing.currency)
          }
          onYes={props.onClear}
          onClose={props.onCloseClear}
        />
      )}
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
/** The item open in its sheet. A receipt typed by hand starts on a new item, to type it in. */
function useOpenId(form: ScanHandOff | null) {
  const [firstNew] = useState(() =>
    (form?.draft.split.items.lines.length ?? 0) === 0 ? newItemLine() : null,
  );
  const [openId, setOpenId] = useState<string | null>(firstNew?.id ?? null);
  return { firstNew, openId, setOpenId };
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
      sentTo={flow.reader.sentTo}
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

function lineSlots({
  form,
  review,
  flags,
  pictures,
  session,
  receiptTotal,
  setOpenId,
  desk,
}: {
  form: ScanHandOff;
  review: ReviewState;
  flags: ReturnType<typeof scanFlags>;
  pictures: ReviewPictures | null;
  session: ScanFlowState['session'];
  receiptTotal: number | null;
  setOpenId: (id: string | null) => void;
  desk: ReturnType<typeof useDesk>;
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
  const placesWith = itemPlaces(form, review, pictures);
  const placesOf = (line: ItemLineDraft) =>
    placesWith(
      line,
      items,
      (next, openId) => {
        setItems(next);
        setOpenId(openId);
      },
      desk.places,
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

/**
 * The places of an item in its sheet ("1 of 3", "Not a X", "Split all"); after a split the sheet
 * stays on the line `openId` that holds the rest. `at` switches places with ‹ › on a wide window.
 */
function itemPlaces(form: ScanHandOff, review: ReviewState, pictures: ReviewPictures | null) {
  const peekOfPlace = linePeek(form, review, pictures);
  const { currency } = form;
  return (
    line: ItemLineDraft,
    items: ItemsDraft,
    onItems: (next: ItemsDraft, openId: string | null) => void,
    at?: { at: number; onAt: (index: number) => void },
  ) => (
    <ItemPlaces
      key={line.id}
      line={line}
      peekOf={peekOfPlace}
      onSplitOff={(place) => {
        const rest = partsOf(line).find((p) => p.id !== place.id);
        const next = splitOff(items, line.id, place.id, currency);
        onItems(next, rest === undefined ? null : lineHolding(next, rest.id));
      }}
      onSplitAll={() => {
        const next = splitAll(items, line.id);
        const first = partsOf(line)[0];
        onItems(next, first === undefined ? null : lineHolding(next, first.id));
      }}
      {...(at === undefined ? {} : { desk: at })}
    />
  );
}

/** Assign items on a wide window (board ScanItemsDeskAssign): the receipt pane and places. */
export function scanDesk(
  form: ScanHandOff,
  review: ReviewState,
  pictures: ReviewPictures | null,
): ScanDesk {
  const viewer = pictures?.viewer ?? null;
  return {
    pane: (lines) =>
      viewer === null || viewer.kind === 'server'
        ? null
        : { ...viewer, lines: viewerLinesOf(lines, form.lineKeys, review) },
    places: itemPlaces(form, review, pictures),
  };
}

/** The line whose places hold the place `placeId`, after a change: the sheet follows it. */
function lineHolding(items: ItemsDraft, placeId: string): string | null {
  return items.lines.find((l) => partsOf(l).some((p) => p.id === placeId))?.id ?? null;
}

/** The cut-out of the receipt where a line was read, for its item sheet; null when unknown. */
export function linePeek(form: ScanHandOff, review: ReviewState, pictures: ReviewPictures | null) {
  return (line: ItemLineDraft, context?: number): ReactNode => {
    const key = partsOf(line)
      .map((p) => form.lineKeys[p.id])
      .find((k) => k !== undefined);
    const read = key === undefined ? undefined : review.lines.find((l) => l.key === key);
    const target = peekOf(pictures?.strips, read?.position);
    return target === null ? null : <PeekCanvas target={{ ...target, context }} />;
  };
}
