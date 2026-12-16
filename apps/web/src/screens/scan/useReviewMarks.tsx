import { useEffect, useState, type ReactNode } from 'react';
import type { CompareSide, ItemPosition, RowChoice } from '@balance/core';
import type { MarkInfo, ReviewMarks } from '../../features/scan/compare';
import type { ReviewLine } from '../../features/scan/review';
import type { PeekPicture } from '../../features/receipt-pictures/peek';
import type { PeekTarget } from '../receipt-pictures/LinePeek';
import { LineMark, markButtonId, TotalsMark } from './CompareMarks';

/*
 * The marks of a compare in the review (`ReviewView`): which panels are open, the last one
 * visited, where focus goes next, and a side picked for a line changed by hand.
 */

/** What the member can do with a mark. The screen above keeps the compare state. */
export interface ReviewCompareActions {
  onPick: (rowId: string, choice: RowChoice) => void;
  /** True when the line of the row was changed by hand: taking a side asks first. */
  isEdited?: (rowId: string) => boolean;
  onSettle: (id: string) => void;
  onTotals: (side: CompareSide) => void;
  onCompareAll: () => void;
}

/** The peek of a line: its box on the processed picture the reader read, or null. */
export function peekOf(
  strips: readonly (PeekPicture | null)[] | undefined,
  position: ItemPosition | null | undefined,
): PeekTarget | null {
  if (position === null || position === undefined) return null;
  const picture = strips?.[position.page] ?? null;
  if (picture === null) return null;
  return {
    picture,
    index: position.page,
    box: position.box,
    ...(position.coupon === undefined ? {} : { coupon: position.coupon }),
  };
}

interface ReviewMarksInput {
  marks: ReviewMarks | null;
  compare: ReviewCompareActions | undefined;
  currency: string;
  strips: readonly (PeekPicture | null)[] | undefined;
  rowPosition: ((rowId: string) => ItemPosition | null) | undefined;
  /** Changes when the lines change, to move focus after them. */
  lines: readonly ReviewLine[];
}

export interface ReviewMarkControls {
  markOf: (line: ReviewLine) => MarkInfo | undefined;
  renderMark: (info: MarkInfo, position?: ItemPosition | null) => ReactNode;
  /** The mark of the totals, or null when there is no compare. */
  totalsMark: ReactNode;
  /** Opens the next mark the readers still disagree on. */
  nextMark: () => void;
}

export function useReviewMarks({
  marks,
  compare,
  currency,
  strips,
  rowPosition,
  lines,
}: ReviewMarksInput): ReviewMarkControls {
  const [openMarks, setOpenMarks] = useState<Readonly<Record<string, boolean>>>({});
  const [cursor, setCursor] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  // A side the member chose for a line they changed by hand, waiting for a yes.
  const [confirmPick, setConfirmPick] = useState<{ id: string; choice: RowChoice } | null>(null);

  useEffect(() => {
    if (focusId === null) return;
    const el = document.getElementById(markButtonId(focusId));
    el?.focus();
    el?.scrollIntoView?.({ block: 'center' });
    setFocusId(null);
  }, [focusId, lines]);

  const toggleMark = (id: string) => {
    setOpenMarks((o) => ({ ...o, [id]: !o[id] }));
    setCursor(id);
  };
  const visit = (id: string, open = true) => {
    setCursor(id);
    setFocusId(id);
    if (open) setOpenMarks((o) => ({ ...o, [id]: true }));
  };
  const nextMark = () => {
    if (marks === null || marks.unresolved.length === 0) return;
    const order = [...marks.marks.keys(), ...(marks.totals.differs ? ['totals'] : [])];
    const from = cursor === null ? -1 : order.indexOf(cursor);
    const next =
      order.slice(from + 1).find((id) => marks.unresolved.includes(id)) ?? marks.unresolved[0];
    if (next !== undefined) visit(next);
  };
  const pick = (id: string, choice: RowChoice, confirmed = false) => {
    const current = marks?.marks.get(id)?.choice;
    if (!confirmed && choice !== current && compare?.isEdited?.(id) === true) {
      setConfirmPick({ id, choice });
      return;
    }
    setConfirmPick(null);
    compare?.onPick(id, choice);
    visit(id, true);
  };
  const markOf = (line: ReviewLine): MarkInfo | undefined =>
    line.rowId === undefined ? undefined : marks?.marks.get(line.rowId);
  const renderMark = (info: MarkInfo, position?: ItemPosition | null) => (
    <LineMark
      info={info}
      currency={currency}
      peek={peekOf(strips, position ?? rowPosition?.(info.row.id) ?? null)}
      confirm={confirmPick?.id === info.row.id ? confirmPick.choice : null}
      onConfirm={() => {
        if (confirmPick !== null) pick(confirmPick.id, confirmPick.choice, true);
      }}
      onCancelConfirm={() => setConfirmPick(null)}
      open={openMarks[info.row.id] === true}
      onToggle={() => toggleMark(info.row.id)}
      onPick={(choice) => pick(info.row.id, choice)}
      onSettle={() => {
        compare?.onSettle(info.row.id);
        visit(info.row.id, true);
      }}
    />
  );
  const totalsMark =
    marks !== null && compare !== undefined ? (
      <TotalsMark
        marks={marks}
        open={openMarks.totals === true}
        onToggle={() => toggleMark('totals')}
        onPick={(side) => {
          compare.onTotals(side);
          visit('totals');
        }}
        onSettle={() => {
          compare.onSettle('totals');
          visit('totals');
        }}
      />
    ) : null;
  return { markOf, renderMark, totalsMark, nextMark };
}
