import type { ReactNode } from 'react';
import { ChevronRightIcon, PlusIcon } from '../../components/icons';
import { formatAmount } from '../../features/expenses/format';
import { hasExtras, itemCounts, unassignedCount } from '../../features/expenses/items-card';
import type { MemberOption } from '../../features/expenses/members';
import type { SplitDraft, SplitEvaluation } from '../../features/expenses/split-draft';
import { t } from '../../i18n';
import '../../styles/items-card.css';

interface ItemsCardProps {
  split: SplitDraft;
  evaluation: SplitEvaluation;
  currency: string;
  members: readonly MemberOption[];
  /** "+ Add item" and "Open items": the Assign items view of the form. */
  onOpen: () => void;
  /** "Scan the receipt" on a new expense; null on an expense that is saved. */
  scan: ReactNode;
}

/**
 * The Items tab of the split card. With no items yet (board AddExpenseItemsNew): what to do,
 * "+ Add item" and "Scan the receipt". With items (board EditExpenseItems): what each person had,
 * read-only, and "Open items" with how many there are and whether all have someone.
 */
export default function ItemsCard(props: ItemsCardProps) {
  const { split, evaluation, currency } = props;
  const c = t.sheets.items;
  const lines = split.items.lines;
  if (lines.length === 0) {
    return (
      <div className="items-card">
        <p className="items-card__empty">{c.empty}</p>
        <button type="button" className="items-card__action" onClick={props.onOpen}>
          <PlusIcon className="icon" />
          {c.add}
        </button>
        {props.scan}
      </div>
    );
  }
  const counts = itemCounts(split.items);
  const extras = hasExtras(evaluation.preview);
  const amounts = new Map<string, number>(
    evaluation.preview?.members.map((m) => [m.member_id, m.total]) ?? [],
  );
  // Who had items, and who carries a part of the receipt without items (a service charge).
  const rows = props.members.filter((m) => counts.has(m.id) || (amounts.get(m.id) ?? 0) !== 0);
  const free = unassignedCount(split.items);
  const openLine = [
    c.count(lines.length),
    free === 0 ? c.allAssigned : c.notAssigned(free),
    ...(extras ? [c.extrasShared] : []),
  ].join(' · ');
  return (
    <div className="items-card">
      <ul aria-label={c.rows} className="split-card__rows">
        {rows.map((m) => {
          const n = counts.get(m.id) ?? 0;
          const count = c.count(n);
          const amount = amounts.get(m.id);
          return (
            <li key={m.id} className="split-line">
              <span className="split-line__who">
                <span className="split-line__name">{m.name}</span>
                {n === 0 ? null : (
                  <span className="split-line__sub">{extras ? c.withExtras(count) : count}</span>
                )}
              </span>
              <span className="split-line__amount">
                {amount === undefined ? '–' : formatAmount(amount, currency)}
              </span>
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        className="items-card__open"
        aria-label={c.open}
        aria-describedby="items-card-open-line"
        onClick={props.onOpen}
      >
        <span className="items-card__open-text">
          <span className="items-card__open-title">{c.open}</span>
          <span id="items-card-open-line" className="items-card__open-line">
            {openLine}
          </span>
        </span>
        <ChevronRightIcon className="icon" />
      </button>
    </div>
  );
}
