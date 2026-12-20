import type { CompareField, CompareTotalsField } from '@balance/receipt-reader';
import type { ScanDraft, ScanDraftItem } from '@balance/schema';
import { formatAmount } from '../../components/money';
import { t } from '../../i18n';

// A difference shows with an icon and its name, never by colour alone.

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

function totalsValue(draft: ScanDraft, field: CompareTotalsField): string {
  const c = t.scan.compare;
  const money = (n: number | null | undefined) =>
    n === null || n === undefined ? t.common.none : formatAmount(n, draft.currency);
  switch (field) {
    case 'currency':
      return draft.currency;
    case 'tax':
      return money(draft.tax_minor);
    case 'tax_included':
      return draft.tax_included === true ? c.yes : c.no;
    case 'service':
      return money(draft.service_minor ?? 0);
    case 'tip':
      return money(draft.tip_minor);
    case 'discount':
      return money(draft.discount_minor);
    case 'total':
      return money(draft.total_minor);
    case 'item_count':
      return draft.item_count === undefined ? t.common.none : String(draft.item_count);
    case 'savings':
      return draft.savings_minor === undefined ? t.common.none : money(draft.savings_minor);
    case 'tax_groups': {
      const groups = draft.tax_groups ?? [];
      if (groups.length === 0) return t.common.none;
      return groups
        .map((g) => {
          const rate = g.rate === undefined ? '' : ` ${g.rate}%`;
          const tax =
            g.tax_minor === undefined ? '' : ` ${formatAmount(g.tax_minor, draft.currency)}`;
          return `${g.code}${rate}${tax}`;
        })
        .join(', ');
    }
  }
}
