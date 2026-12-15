import { inferTaxCodes, scanTaxWarnings } from '@balance/core';
import type { ScanDraft, ScanWarning } from '@balance/schema';
import { parseAmountText } from '../expenses/money-input';
import type { ItemLineDraft } from '../expenses/split-draft';
import { partsOf } from './combine';
import type { ScanHandOff } from './hand-off';
import { LIVE_TAX_WARNINGS, type ReviewState } from './review';

/*
 * The tax and count checks of a reading, run on the form's lines as the person edits them (Scan
 * into Items): the printed tax table, item count and savings against the lines now. The printed
 * values come from the reading; the form never edits them. When one line is the cause (a line
 * moved to the wrong tax group), it is named with the group it fits.
 */

export interface TaxChecks {
  /** Core's checks of the lines now, receipt level (`LIVE_TAX_WARNINGS`). */
  checks: ScanWarning[];
  /** By place id: the tax code the line fits, when moving it there clears the group checks. */
  causes: Record<string, string>;
}

const none: TaxChecks = { checks: [], causes: {} };

/**
 * The scan draft of the form's lines with the printed values of the reading, with the form line of
 * each item, or null while an amount does not read. A line below 0 counts as a discount.
 */
function scanOf(form: ScanHandOff, review: ReviewState) {
  const { currency } = form;
  const minor = (text: string) => {
    const parsed = parseAmountText(text, currency, { allowNegative: true, emptyIsZero: true });
    return parsed.ok ? parsed.amount : null;
  };
  const { items: draft } = form.draft.split;
  const prices = draft.lines.map((line) => minor(line.price));
  const tax = minor(draft.tax);
  const discount = minor(draft.discount);
  const tip = minor(draft.tip);
  if (prices.includes(null) || tax === null || discount === null || tip === null) return null;
  const lines = draft.lines.filter((_, i) => (prices[i] ?? 0) > 0);
  const off = prices.reduce<number>((n, p) => n + Math.min(p ?? 0, 0), 0);
  const items = lines.map((line) => {
    const price = minor(line.price) ?? 0;
    return {
      name: line.name,
      quantity: line.quantity ?? 1,
      unit_minor: null,
      line_minor: price + (line.coupon ?? 0),
      ...(line.taxCode === undefined ? {} : { tax_code: line.taxCode }),
      ...(line.coupon === undefined ? {} : { coupon_minor: line.coupon }),
    };
  });
  const amounts = new Map(draft.taxGroups?.map((g) => [g.code, g.amount]));
  const groups = review.taxGroups.map((g) => ({
    code: g.code,
    ...(g.rate === '' ? {} : { rate: g.rate }),
    ...(g.printedNet === null ? {} : { net_minor: g.printedNet }),
    ...(amounts.has(g.code) ? { tax_minor: amounts.get(g.code) } : {}),
  }));
  const scan: ScanDraft = {
    currency,
    items,
    tax_minor: tax,
    tax_included: draft.taxIncluded,
    tip_minor: tip,
    discount_minor: discount - off,
    total_minor: form.printedTotal,
    ...(groups.length === 0 ? {} : { tax_groups: groups }),
    ...(review.printedItemCount === null ? {} : { item_count: review.printedItemCount }),
    ...(review.printedSavings === null ? {} : { savings_minor: review.printedSavings }),
  };
  return { scan, lines };
}

const live = (scan: ScanDraft) =>
  scanTaxWarnings(scan).filter((w) => LIVE_TAX_WARNINGS.includes(w.code));

const groupProblem = (w: ScanWarning) =>
  w.code === 'tax_group_net_mismatch' || w.code === 'tax_group_empty';

/** The checks of the form's lines now, and the line that causes a group check, if one does. */
export function formTaxChecks(form: ScanHandOff, review: ReviewState): TaxChecks {
  const made = scanOf(form, review);
  if (made === null) return none;
  const { scan, lines } = made;
  const checks = live(scan);
  if (!checks.some(groupProblem)) return { checks, causes: {} };
  const groups = scan.tax_groups ?? [];
  const causes: Record<string, string> = {};
  scan.items.forEach((item, i) => {
    const open = scan.items.map((it, k) => (k === i ? { ...it, tax_code: null } : it));
    const code = inferTaxCodes(open, groups, scan.tax_included === true).codes[i];
    if (code === null || code === undefined || code === item.tax_code) return;
    const moved = scan.items.map((it, k) => (k === i ? { ...it, tax_code: code } : it));
    if (live({ ...scan, items: moved }).some(groupProblem)) return;
    const line = lines[i] as ItemLineDraft;
    causes[(partsOf(line)[0] ?? line).id] = code;
  });
  return { checks, causes };
}
