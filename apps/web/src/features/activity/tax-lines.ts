import type { ExpenseRecord } from '@balance/core';
import { t } from '../../i18n';
import { formatAmount } from '../currency/format';

type Data = ExpenseRecord['data'];
type ItemInputs = Extract<Data['split'], { method: 'item' }>['inputs'];

const a = t.activity;

function itemInputs(data: Data): ItemInputs | null {
  return data.split.method === 'item' ? data.split.inputs : null;
}

/** The inputs without tax codes, coupons, tax groups, and the tax mode: what "other" changes. */
export function withoutTaxData(data: Data): unknown {
  const inputs = itemInputs(data);
  if (inputs === null) return data.split.inputs;
  const rest: Record<string, unknown> = { ...inputs };
  delete rest.tax_groups;
  delete rest.tax_included;
  rest.items = inputs.items.map((line) => {
    const plain: Record<string, unknown> = { ...line };
    delete plain.tax_code;
    delete plain.coupon;
    return plain;
  });
  return rest;
}

/**
 * Lines for the tax part of a receipt edit (04 section 3.11): a changed tax code or coupon of a
 * line, a tax group added, removed, or changed, and the switch between tax on top and tax in the
 * prices. Empty when both versions are not item splits, or nothing of this changed.
 */
export function taxDiffLines(before: Data, after: Data): string[] {
  const was = itemInputs(before);
  const now = itemInputs(after);
  if (was === null || now === null) return [];
  const d = a.diff;
  const out: string[] = [];
  const currency = after.currency;
  const labels = new Map<string, string>();
  for (const i of [...before.items, ...after.items]) {
    if (i.kind === 'item') labels.set(i.id, i.label);
  }
  const nameOf = (id: string): string => labels.get(id)?.trim() || d.taxItem;
  const before_ = new Map(was.items.map((l) => [l.item_id as string, l]));

  for (const line of now.items) {
    const old = before_.get(line.item_id);
    if (old === undefined) continue;
    if ((old.tax_code ?? null) !== (line.tax_code ?? null)) {
      out.push(
        d.change(
          d.taxCodeOf(nameOf(line.item_id)),
          old.tax_code ?? d.taxNone,
          line.tax_code ?? d.taxNone,
        ),
      );
    }
    if ((old.coupon ?? 0) !== (line.coupon ?? 0)) {
      out.push(
        d.change(
          d.couponOf(nameOf(line.item_id)),
          old.coupon === undefined ? d.taxNone : formatAmount(old.coupon, currency),
          line.coupon === undefined ? d.taxNone : formatAmount(line.coupon, currency),
        ),
      );
    }
  }

  const oldGroups = new Map((was.tax_groups ?? []).map((g) => [g.code, g]));
  const newGroups = new Map((now.tax_groups ?? []).map((g) => [g.code, g]));
  for (const [code, g] of newGroups) {
    const old = oldGroups.get(code);
    if (old === undefined) {
      out.push(
        d.added(d.taxGroup(code), d.taxGroupValue(formatAmount(g.amount, currency), g.rate)),
      );
      continue;
    }
    if ((old.rate ?? null) !== (g.rate ?? null)) {
      out.push(
        d.change(
          d.taxRateOf(code),
          old.rate === undefined ? d.taxNone : `${old.rate}%`,
          g.rate === undefined ? d.taxNone : `${g.rate}%`,
        ),
      );
    }
    if (old.amount !== g.amount) {
      out.push(
        d.change(
          d.taxAmountOf(code),
          formatAmount(old.amount, currency),
          formatAmount(g.amount, currency),
        ),
      );
    }
  }
  for (const code of oldGroups.keys()) {
    if (!newGroups.has(code)) out.push(d.removed(d.taxGroup(code)));
  }
  if (was.tax_included !== now.tax_included) {
    out.push(
      d.change(
        d.taxLabel,
        was.tax_included ? d.taxIncludedState : d.taxOnTopState,
        now.tax_included ? d.taxIncludedState : d.taxOnTopState,
      ),
    );
  }
  return out;
}
