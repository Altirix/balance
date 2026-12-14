import type { summarize, SummaryRange } from '@balance/core';
import type { useGroupState } from '../../features/expenses/state';
import { formatAmount } from '../../features/settlements/money';
import type { RangeKey, SummaryView, ViewShape } from '../../features/summary';
import { spanLine } from '../../features/summary/view';
import { t } from '../../i18n';

type GroupState = NonNullable<ReturnType<typeof useGroupState>>;
type Result = ReturnType<typeof summarize>;

/**
 * "Spent together", the total, and "23 expenses over 9 days, €72 a day". A week or a custom range
 * counts all its days (boards SummaryWeekOpened, SummaryCustom); a day says only the count.
 */
export function TotalSection({
  result,
  state,
  shape,
  range,
  wholeSpan,
}: {
  result: Result;
  state: GroupState;
  shape: ViewShape;
  range: SummaryRange;
  /** Count every day of the range (a week, a custom range), not first to last spending. */
  wholeSpan: boolean;
}) {
  const s = t.summary;
  const mixed = Object.values(state.expenses).some(
    (x) => !x.deleted && x.data.currency !== result.currency,
  );
  const span = spanLine(result, shape, range, wholeSpan);
  return (
    <div className="summary__hero">
      <p className="summary__eyebrow">{s.spentTogether}</p>
      <p className="summary__total">{formatAmount(result.total, result.currency)}</p>
      <p className="summary__span">
        {span.text}
        {span.perDay === null ? null : (
          <>
            {', '}
            <em className="summary__per-day">{span.perDay}</em> {s.aDay}
          </>
        )}
      </p>
      {mixed ? <p className="summary__span">{t.currency.summaryNote(result.currency)}</p> : null}
    </div>
  );
}

/** Nothing in the range: offer this year (from this month) or everything. */
export function EmptyRange({
  view,
  onRange,
}: {
  view: SummaryView;
  onRange: (key: RangeKey) => void;
}) {
  const s = t.summary;
  const preset = view.kind === 'preset' ? view.key : null;
  return (
    <div className="empty-state">
      <p className="empty-state__title">{s.emptyTitle}</p>
      {preset === 'thisMonth' ? (
        <button type="button" className="button" onClick={() => onRange('thisYear')}>
          {s.emptyThisYear}
        </button>
      ) : preset !== 'all' ? (
        <button type="button" className="button" onClick={() => onRange('all')}>
          {s.emptyAll}
        </button>
      ) : null}
    </div>
  );
}
