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
  const currency = after.currency;
  return [
    ...lineTaxLines(before, after, was, now),
    ...groupLines(was, now, currency),
    ...modeLines(was, now),
  ];
}

type ItemLine = ItemInputs['items'][number];
type Group = NonNullable<ItemInputs['tax_groups']>[number];

const money = (minor: number | undefined, currency: string): string =>
  minor === undefined ? t.common.none : formatAmount(minor, currency);

const percent = (rate: string | undefined): string =>
  rate === undefined ? t.common.none : `${rate}%`;

/** A changed tax code or coupon of each line that is in both versions. */
function lineTaxLines(before: Data, after: Data, was: ItemInputs, now: ItemInputs): string[] {
  const labels = new Map<string, string>();
  for (const i of [...before.items, ...after.items]) {
    if (i.kind === 'item') labels.set(i.id, i.label);
  }
  const nameOf = (id: string): string => labels.get(id)?.trim() || t.common.anItem;
  const old = new Map(was.items.map((l) => [l.item_id as string, l]));
  return now.items.flatMap((line) => {
    const prev = old.get(line.item_id);
    return prev === undefined ? [] : oneLineTax(prev, line, nameOf(line.item_id), after.currency);
  });
}

function oneLineTax(old: ItemLine, line: ItemLine, name: string, currency: string): string[] {
  const d = a.diff;
  const out: string[] = [];
  if ((old.tax_code ?? null) !== (line.tax_code ?? null)) {
    out.push(
      d.change(d.taxCodeOf(name), old.tax_code ?? t.common.none, line.tax_code ?? t.common.none),
    );
  }
  if ((old.coupon ?? 0) !== (line.coupon ?? 0)) {
    out.push(d.change(d.couponOf(name), money(old.coupon, currency), money(line.coupon, currency)));
  }
  return out;
}

/** Tax groups added, changed (rate, amount) and removed. */
function groupLines(was: ItemInputs, now: ItemInputs, currency: string): string[] {
  const d = a.diff;
  const oldGroups = new Map((was.tax_groups ?? []).map((g) => [g.code, g]));
  const newGroups = new Map((now.tax_groups ?? []).map((g) => [g.code, g]));
  const out: string[] = [];
  for (const [code, g] of newGroups) out.push(...oneGroup(code, oldGroups.get(code), g, currency));
  for (const code of oldGroups.keys()) {
    if (!newGroups.has(code)) out.push(d.removed(d.taxGroup(code)));
  }
  return out;
}

function oneGroup(code: string, old: Group | undefined, g: Group, currency: string): string[] {
  const d = a.diff;
  if (old === undefined) {
    return [d.added(d.taxGroup(code), d.taxGroupValue(formatAmount(g.amount, currency), g.rate))];
  }
  const out: string[] = [];
  if ((old.rate ?? null) !== (g.rate ?? null)) {
    out.push(d.change(d.taxRateOf(code), percent(old.rate), percent(g.rate)));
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
  return out;
}

/** The switch between tax on top and tax in the prices. */
function modeLines(was: ItemInputs, now: ItemInputs): string[] {
  const d = a.diff;
  if (was.tax_included === now.tax_included) return [];
  const mode = (included: boolean | undefined) => (included ? d.taxIncludedState : d.taxOnTopState);
  return [d.change(t.common.tax, mode(was.tax_included), mode(now.tax_included))];
}
