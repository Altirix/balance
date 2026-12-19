import type { ReceiptAssignView } from '@balance/core';
import { t } from '../../i18n';
import { formatAmount } from '../../features/expenses/format';

import { MemberAvatar } from '../../components/MemberAvatar';

interface TotalsProps {
  view: ReceiptAssignView;
  currency: string;
  nameOf: (memberId: string) => string;
  /** Avatar tones by member, in join order. */
  tones: ReadonlyMap<string, number>;
  /** Members shown even with a total of 0. */
  listed: ReadonlySet<string>;
}

/** Net and tax of a part, as the core view gives them (04 section 3.11). */
interface TaxParts {
  net: number;
  tax: number;
}

/**
 * Parts of one member total that are not the items: "Tax 1.00, Tip 2.00". With `taxed` (the
 * receipt has tax codes, or its prices include tax) the tax is the exact tax of the member, which
 * can be 0: "Net 11.70, Tax 0.00".
 */
function partsText(
  part: { discount: number; tax: number; service: number; tip: number },
  currency: string,
  taxed?: TaxParts,
): string {
  const s = t.receipt.assign;
  return [
    taxed !== undefined ? `${s.partNet} ${formatAmount(taxed.net, currency)}` : null,
    part.discount !== 0 ? `${t.common.discount} ${formatAmount(part.discount, currency)}` : null,
    taxed !== undefined
      ? `${t.common.tax} ${formatAmount(taxed.tax, currency)}`
      : part.tax !== 0
        ? `${t.common.tax} ${formatAmount(part.tax, currency)}`
        : null,
    part.service !== 0 ? `${s.partService} ${formatAmount(part.service, currency)}` : null,
    part.tip !== 0 ? `${t.common.tip} ${formatAmount(part.tip, currency)}` : null,
  ]
    .filter((x): x is string => x !== null)
    .join(', ');
}

/** Each member total, the part nobody has yet, and the receipt total. All from core. */
export function Totals({ view, currency, nameOf, tones, listed }: TotalsProps) {
  const s = t.receipt.assign;
  const rows = view.members.filter((m) => listed.has(m.member_id) || m.total !== 0);
  const open = view.unassigned.length;
  // A receipt with tax codes, or with prices that include tax, shows net and tax for everyone.
  const taxed = view.receiptTax.tax > 0 && (view.taxGroups.length > 0 || view.taxIncluded);
  const taxOf = new Map<string, TaxParts>(view.memberTaxes.map((x) => [x.member_id, x]));
  return (
    <section aria-labelledby="assign-totals-title" className="assign-totals">
      <h2 id="assign-totals-title">{s.totalsHeading}</h2>
      <ul className="assign-totals__list">
        {rows.map((m) => {
          const mt = taxOf.get(m.member_id);
          const parts = partsText(m, currency, taxed ? mt : undefined);
          return (
            <li key={m.member_id} className="assign-totals__row">
              <span className="assign-totals__who">
                <MemberAvatar
                  name={nameOf(m.member_id)}
                  index={tones.get(m.member_id) ?? 0}
                  size="row"
                />
                <span>
                  <span className="assign-totals__name">{nameOf(m.member_id)}</span>
                  {parts === '' ? null : (
                    <span className="assign-totals__parts">
                      {taxed
                        ? parts
                        : `${t.common.items} ${formatAmount(m.items, currency)}, ${parts}`}
                    </span>
                  )}
                </span>
              </span>
              <span className="assign-totals__amount">{formatAmount(m.total, currency)}</span>
            </li>
          );
        })}
        {open > 0 ? (
          <li className="assign-totals__row assign-totals__row--open">
            <span>
              <span className="assign-totals__name">{t.common.notAssignedYet}</span>
              <span className="assign-totals__parts">
                {s.unassignedAmount(open, formatAmount(view.unassignedAmounts.total, currency))}
              </span>
              {taxed ? (
                <span className="assign-totals__parts">
                  {partsText(view.unassignedAmounts, currency, view.unassignedTax)}
                </span>
              ) : null}
            </span>
            <span className="assign-totals__amount">
              {formatAmount(view.unassignedAmounts.total, currency)}
            </span>
          </li>
        ) : null}
        <li className="assign-totals__row assign-totals__row--total">
          <span>
            <span className="assign-totals__name">{t.common.receiptTotal}</span>
            {taxed ? (
              <span className="assign-totals__parts">
                {partsText(view.receipt, currency, view.receiptTax)}
              </span>
            ) : null}
          </span>
          <span className="assign-totals__amount">
            {formatAmount(view.receipt.total, currency)}
          </span>
        </li>
      </ul>
    </section>
  );
}
