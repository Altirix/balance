import type { MemberSpend } from '@balance/core';
import { formatAmount } from '../../features/settlements/money';
import { t } from '../../i18n';

interface MemberRowsProps {
  rows: readonly MemberSpend[];
  currency: string;
}

/** By member (board SummaryScrolled): name, what they paid, and their share in bold. */
export function MemberRows({ rows, currency }: MemberRowsProps) {
  const s = t.summary;
  return (
    <>
      <table className="member-rows">
        <caption className="sr-only">{s.memberTable}</caption>
        <thead className="sr-only">
          <tr>
            <th scope="col">{s.columnMember}</th>
            <th scope="col">{s.columnPaid}</th>
            <th scope="col">{s.columnShareOwed}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.memberId}>
              <th scope="row">{row.name}</th>
              <td className="member-rows__paid">{s.paid(formatAmount(row.paid, currency))}</td>
              <td className="member-rows__share">{formatAmount(row.share, currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="summary-card__note">{s.shareNote}</p>
    </>
  );
}
