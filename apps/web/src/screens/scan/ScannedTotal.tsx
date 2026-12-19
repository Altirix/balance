import type { ReactNode } from 'react';
import { formatAmount } from '../../features/expenses/format';
import { parseAmountText } from '../../features/expenses/money-input';
import {
  addDifferenceLine,
  itemsSumAsAmount,
  printedTotalGap,
  type ScanHandOff,
} from '../../features/scan/hand-off';
import { addGhost, flagsOfLine, type ScanFlags } from '../../features/scan/flags';
import type { ReviewState } from '../../features/scan/review';
import { t } from '../../i18n';
import type { ScanFlowState } from './scan-flow';
import { TotalCheck, type TotalSuggestion } from './TotalCheck';

/** The red total card over "Use these items" when the items miss the printed total. */
export function totalCheckOf(p: {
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
