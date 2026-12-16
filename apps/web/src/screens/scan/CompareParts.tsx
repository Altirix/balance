import type { CompareField, CompareTotalsField } from '@balance/receipt-reader';
import type { ScanDraft, ScanDraftItem } from '@balance/schema';
import { formatAmount } from '../../features/expenses/format';
import { t } from '../../i18n';
import { totalsValue } from './compare-format';

/*
 * Small parts that the compare view and the marks of the review share: a line of one reading with
 * its differing fields marked, and the totals of the two readings side by side. A difference is
 * shown with an icon and its name, never by colour alone.
 */

function Piece({
  field,
  differs,
  children,
}: {
  field: CompareField;
  differs: boolean;
  children: string;
}) {
  const c = t.scan.compare;
  if (!differs) return <span className="compare-piece">{children}</span>;
  return (
    <span className="compare-piece compare-piece--differs" data-field={field}>
      <span className="compare-piece__icon" aria-hidden="true">
        {'≠'}
      </span>
      <span className="compare-piece__label" aria-hidden="true">
        {c.fields[field]}
      </span>
      <span className="sr-only">{c.fieldDiffers(c.fields[field])}</span>
      {children}
    </span>
  );
}

/** One reading of a line, short: name, price, quantity, code, coupon. Differing fields are marked. */
export function ReadingText({
  item,
  fields,
  currency,
}: {
  item: ScanDraftItem;
  fields: readonly CompareField[];
  currency: string;
}) {
  const c = t.scan.compare;
  const differs = (f: CompareField) => fields.includes(f);
  const coupon = item.coupon_minor ?? 0;
  return (
    <span className="compare-reading">
      <Piece field="name" differs={differs('name')}>
        {item.name.trim() === '' ? t.common.unnamedLine : item.name}
      </Piece>
      <Piece field="price" differs={differs('price')}>
        {formatAmount(item.line_minor, currency)}
      </Piece>
      {item.quantity > 1 || differs('quantity') ? (
        <Piece field="quantity" differs={differs('quantity')}>
          {c.quantityOf(item.quantity)}
        </Piece>
      ) : null}
      {item.tax_code !== undefined || differs('tax_code') ? (
        <Piece field="tax_code" differs={differs('tax_code')}>
          {item.tax_code ?? c.noCode}
        </Piece>
      ) : null}
      {coupon > 0 || differs('coupon') ? (
        <Piece field="coupon" differs={differs('coupon')}>
          {coupon > 0 ? c.couponOf(formatAmount(coupon, currency)) : c.noCoupon}
        </Piece>
      ) : null}
    </span>
  );
}

/** The parts of the totals block that differ, one row each, the device reading beside the server's. */
export function TotalsTable({
  device,
  server,
  fields,
}: {
  device: ScanDraft;
  server: ScanDraft;
  fields: readonly CompareTotalsField[];
}) {
  const c = t.scan.compare;
  return (
    <table className="compare-totals">
      <thead>
        <tr>
          <th scope="col">
            <span className="sr-only">{t.common.totalsAndTaxTable}</span>
          </th>
          <th scope="col">{t.common.onDeviceOcr}</th>
          <th scope="col">{t.common.externalLlm}</th>
        </tr>
      </thead>
      <tbody>
        {fields.map((f) => (
          <tr key={f}>
            <th scope="row">
              <span className="compare-piece__icon" aria-hidden="true">
                {'≠'}
              </span>{' '}
              {c.totalsFields[f]}
            </th>
            <td>{totalsValue(device, f)}</td>
            <td>{totalsValue(server, f)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
