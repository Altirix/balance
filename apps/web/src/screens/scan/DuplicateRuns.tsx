import { useMemo, useState } from 'react';
import { formatAmount } from '../../features/expenses/format';
import {
  duplicateGroups,
  factsAgree,
  listFacts,
  withoutLines,
  type DuplicateGroup,
  type ListFacts,
} from '../../features/scan/duplicates';
import type { ReviewContext, ReviewState } from '../../features/scan/review';
import { t } from '../../i18n';

/** The keys of lines that may be a second copy, for the mark on each line. */
export function useDuplicateKeys(state: ReviewState): ReadonlySet<string> {
  return useMemo(() => new Set(duplicateGroups(state).flatMap((g) => g.copyKeys)), [state]);
}

function factsText(facts: ListFacts | null, currency: string): string {
  const d = t.scan.review.duplicates;
  if (facts === null) return d.noTotal;
  const total =
    facts.total === 'agrees'
      ? d.totalAgrees
      : facts.total === 'differs'
        ? d.totalDiffers(formatAmount(Math.abs(facts.difference ?? 0), currency))
        : d.noTotal;
  return facts.items === null ? total : `${d.items(facts.items, facts.printedItems)}, ${total}`;
}

/**
 * The duplicate check of the review: each run of lines that reads the same as an earlier run,
 * with the printed facts now and without the copy, and one tap to remove it.
 */
export function DuplicateRuns(props: {
  state: ReviewState;
  ctx: ReviewContext;
  onChange: (update: (s: ReviewState) => ReviewState) => void;
}) {
  const { state, ctx, onChange } = props;
  const d = t.scan.review.duplicates;
  const [done, setDone] = useState<string | null>(null);
  const groups = useMemo(() => duplicateGroups(state), [state]);
  const now = useMemo(
    () => (groups.length === 0 ? null : listFacts(state, ctx)),
    [groups, state, ctx],
  );
  if (groups.length === 0) {
    return done === null ? null : (
      <p className="sr-only" role="status">
        {done}
      </p>
    );
  }
  return (
    <div className="scan-duplicates" data-testid="scan-duplicates">
      <h3 className="scan-duplicates__title">{d.title}</h3>
      <ul className="scan-duplicates__list">
        {groups.map((g) => (
          <DuplicateCard
            key={g.id}
            group={g}
            now={now}
            state={state}
            ctx={ctx}
            onRemove={() => {
              setDone(d.removed(g.copyKeys.length));
              onChange((s) => withoutLines(s, g.copyKeys));
            }}
          />
        ))}
      </ul>
      <p className="sr-only" role="status">
        {done ?? ''}
      </p>
    </div>
  );
}

function DuplicateCard(props: {
  group: DuplicateGroup;
  now: ListFacts | null;
  state: ReviewState;
  ctx: ReviewContext;
  onRemove: () => void;
}) {
  const { group: g, now, state, ctx } = props;
  const d = t.scan.review.duplicates;
  const after = useMemo(
    () => listFacts(withoutLines(state, g.copyKeys), ctx),
    [state, ctx, g.copyKeys],
  );
  const nowOk = factsAgree(now);
  const afterOk = factsAgree(after);
  const verdict =
    afterOk === true && nowOk !== true
      ? d.backed
      : nowOk === true && afterOk !== true
        ? d.kept
        : d.unsure;
  const n = g.copyKeys.length;
  return (
    <li
      className="scan-duplicates__item"
      data-testid="scan-duplicate"
      data-backed={afterOk === true && nowOk !== true ? 'yes' : 'no'}
    >
      <p id={`duplicate-${g.id}`}>
        {d.message(g.copyAt, g.copyAt + n - 1, g.firstAt, g.firstAt + n - 1)}
      </p>
      <dl className="scan-duplicates__facts">
        <div>
          <dt>{t.common.now}</dt>
          <dd data-testid="duplicate-now">{factsText(now, state.currency)}</dd>
        </div>
        <div>
          <dt>{d.without}</dt>
          <dd data-testid="duplicate-after">{factsText(after, state.currency)}</dd>
        </div>
      </dl>
      <p className="field__hint">{verdict}</p>
      <button
        type="button"
        className="button button--secondary"
        aria-describedby={`duplicate-${g.id}`}
        onClick={props.onRemove}
      >
        {d.remove}
      </button>
    </li>
  );
}
