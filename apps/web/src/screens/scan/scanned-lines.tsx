import type { ReactNode } from 'react';
import type { ItemLineDraft, ItemsDraft } from '../../features/expenses/split-draft';
import { combineWith, partsOf, splitAll, splitOff } from '../../features/scan/combine';
import { copyFacts, keepBoth, removeCopy } from '../../features/scan/duplicates';
import type { ScanHandOff } from '../../features/scan/hand-off';
import {
  addGhost,
  flagsOfLine,
  useRead as readInto,
  type ScanFlags,
} from '../../features/scan/flags';
import type { ReviewState } from '../../features/scan/review';
import { PeekCanvas } from '../receipt-pictures/LinePeek';
import type { ViewerLine } from '../receipt-pictures/ReceiptViewer';
import type { ScanDesk } from '../expenses/scan-step';
import { GhostRow, ReadsCard, TwiceCard } from './FlagPills';
import { CombineRows, ItemPlaces } from './ItemPlaces';
import { peekOf, type ReviewPictures, type ScanFlowState } from './scan-flow';
import type { useDesk } from './ScanDesk';

/*
 * What the lines of the scanned receipt show besides their name and price: the flags, the lines
 * only one reader found, what each reader read, the places of an item on the receipt, and the
 * rows to combine it with. Shared by the Scanned receipt and the form's Items (Scan into Items).
 */

/** The items the viewer marks on the photos: each draft line where its review line was read. */
export function viewerLinesOf(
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

/** The parts of each line of the Scanned receipt (ScannedReceipt). */
export function lineSlots({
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
  flags: ScanFlags;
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
