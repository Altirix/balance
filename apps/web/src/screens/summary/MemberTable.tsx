import type { MemberSpend } from '@balance/core';
import { formatAmount } from '../../features/settlements/money';
import { TableScroll } from '../../components/TableScroll';
import { t } from '../../i18n';

interface MemberTableProps {
  rows: readonly MemberSpend[];
  currency: string;
}

/** Table of what each member's share was and what each member paid. */
export function MemberTable({ rows, currency }: MemberTableProps) {
  const s = t.summary;
  return (
    <>
      <TableScroll label={s.memberTable}>
        <table className="summary-table">
          <caption className="sr-only">{s.memberTable}</caption>
          <thead>
            <tr>
              <th scope="col">{s.columnMember}</th>
              <th scope="col">{s.columnShareOwed}</th>
              <th scope="col">{s.columnPaid}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.memberId}>
                <th scope="row">{row.name}</th>
                <td>{formatAmount(row.share, currency)}</td>
                <td>{formatAmount(row.paid, currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
      <p className="summary__meta">{s.memberHint}</p>
    </>
  );
}
