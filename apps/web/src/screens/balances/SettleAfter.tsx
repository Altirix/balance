import { formatAmount, formatSigned } from '../../features/settlements/money';
import type { BalanceView } from '../../features/settlements/view';
import { t } from '../../i18n';
import type { PaymentPreview } from './payment-form';

interface SettleAfterProps {
  view: BalanceView;
  preview: PaymentPreview;
  payer: string;
  receiver: string;
}

/**
 * "After this payment" (boards SettleUp, SettleUpPartial): the payer and the receiver with their
 * balance before, struck through, and after; then the transfers left. When this payment is part
 * of a transfer, the rest of that transfer leads, in the accent colour.
 */
export function SettleAfter({ view, preview, payer, receiver }: SettleAfterProps) {
  const s = t.balances.settle;
  const { nameOf, currency } = view;
  const same = (x: { from: string; to: string }) => x.from === payer && x.to === receiver;
  const rest = preview.remaining.filter(same);
  const left = [...rest, ...preview.remaining.filter((x) => !same(x))];
  return (
    <>
      <h2 id="preview-title" className="settle-after__title">
        {s.previewTitle}
      </h2>
      <ul className="settle-after__people">
        {[[payer, preview.fromAfter] as const, [receiver, preview.toAfter] as const].map(
          ([id, after]) => {
            const before = formatSigned(view.balances.get(id) ?? 0, currency);
            return (
              <li key={id} className="settle-after__person">
                <span className="settle-after__name">{nameOf(id)}</span>
                <del className="settle-after__before" aria-label={s.before(before)}>
                  {before}
                </del>
                <span className="settle-after__after" data-sign={Math.sign(after)}>
                  {formatSigned(after, currency)}
                </span>
              </li>
            );
          },
        )}
      </ul>
      <p className="settle-after__left">{s.transfersLeft(left.length)}</p>
      {left.length > 0 ? (
        <ul className="settle-after__transfers">
          {left.map((x) => (
            <li
              key={`${x.from}:${x.to}`}
              className={
                same(x)
                  ? 'settle-after__transfer settle-after__transfer--rest'
                  : 'settle-after__transfer'
              }
            >
              <span>
                {s.arrow(nameOf(x.from), nameOf(x.to))}
                {same(x) ? ` · ${s.restOfThis}` : ''}
              </span>
              <span>{formatAmount(x.amount, currency)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}
