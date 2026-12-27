import type { ReactNode } from 'react';
import type { ItemLineDraft, ItemsDraft } from '../../features/expenses/split';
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
import { PeekCanvas } from '../receipt-pictures/PeekCanvas';
import type { ViewerLine } from '../receipt-pictures/ReceiptViewer';
import { GhostRow, LineFlags, ReadsCard, TwiceCard } from './FlagPills';
import { CombineRows, ItemPlaces } from './ItemPlaces';
import { peekOf, type ReviewPictures, type ScanFlowState } from './scan-screen';
import type { useDesk } from './ScanDesk';

// What a line shows besides its name and price, for the Scanned receipt.

/** Each draft line where its review line was read. */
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
  const lineFlags = (line: ItemLineDraft) => {
    const found = flagsOf(line);
    return found.length === 0 ? undefined : <LineFlags flags={found} currency={currency} />;
  };
  const ghostsAfter = (afterId: string | null) =>
    flags.ghosts
      .filter((g) => g.afterId === afterId)
      .map((g) => (
        <GhostRow
          key={g.rowId}
          ghost={g}
          currency={currency}
          onAdd={() => session.editForm((f) => addGhost(f, g, session.names()))}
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
              // The sheet stays on the line while a place of it is left.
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
          onUse={(value) => setItems(readInto(items, line.id, value, session.names()))}
        />
      </>
    );
  };
  const peekOfPlace = linePeek(form, review, pictures);
  /** "1 of 3", "Not a X", "Split all"; the sheet follows the rest. On a wide window ‹ › move. */
  const placesOf = (line: ItemLineDraft) => {
    const splitTo = (next: ItemsDraft, place: ItemLineDraft | undefined) => {
      setItems(next);
      setOpenId(place === undefined ? null : lineHolding(next, place.id));
    };
    return (
      <ItemPlaces
        key={line.id}
        line={line}
        peekOf={peekOfPlace}
        onSplitOff={(place) =>
          splitTo(
            splitOff(items, line.id, place.id, currency),
            partsOf(line).find((p) => p.id !== place.id),
          )
        }
        onSplitAll={() => splitTo(splitAll(items, line.id), partsOf(line)[0])}
        {...(desk.places === undefined ? {} : { desk: desk.places })}
      />
    );
  };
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
  return { placesOf, scanned: { flagsOf: lineFlags, ghostsAfter, readsOf, combineOf } };
}

function lineHolding(items: ItemsDraft, placeId: string): string | null {
  return items.lines.find((l) => partsOf(l).some((p) => p.id === placeId))?.id ?? null;
}

function linePeek(form: ScanHandOff, review: ReviewState, pictures: ReviewPictures | null) {
  return (line: ItemLineDraft, context?: number): ReactNode => {
    const key = partsOf(line)
      .map((p) => form.lineKeys[p.id])
      .find((k) => k !== undefined);
    const read = key === undefined ? undefined : review.lines.find((l) => l.key === key);
    const target = peekOf(pictures?.strips, read?.position);
    return target === null ? null : <PeekCanvas target={{ ...target, context }} />;
  };
}
