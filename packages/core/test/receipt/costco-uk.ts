import { readFileSync } from 'node:fs';

/*
 * The lines of a real Costco UK receipt (item data only), in print order: name, line amount in
 * pence, VAT code. Prices are before VAT. A coupon is a negative line right after its item. The
 * VAT code of the eggs line was cut off at the paper edge, so it is null. The VAT summary:
 * A 20.00% net 163.74 VAT 32.74, Z 0.00% net 258.27 VAT 0.00, total excl. VAT 422.01, VAT 32.74,
 * total incl. VAT 454.75, 45 items, savings 50.00 from 11 coupons.
 *
 * One copy of the data: fixtures/uk-warehouse.truth.json (the ground truth of the text reader).
 */

interface TruthFile {
  lines: { name: string; lineMinor: number; taxCode: string }[];
  unclearCodes: { line: number; printed: string | null }[];
}

const TRUTH = JSON.parse(
  readFileSync(new URL('./fixtures/uk-warehouse.truth.json', import.meta.url), 'utf8'),
) as TruthFile;

export const COSTCO_UK_LINES: readonly (readonly [string, number, string | null])[] =
  TRUTH.lines.map((line, i) => {
    const unclear = TRUTH.unclearCodes.find((u) => u.line === i);
    return [line.name, line.lineMinor, unclear === undefined ? line.taxCode : unclear.printed];
  });

/** The printed VAT summary of the receipt. */
export const COSTCO_UK_SUMMARY = [
  { code: 'A', rate: '20.00', net_minor: 16374, tax_minor: 3274 },
  { code: 'Z', rate: '0.00', net_minor: 25827, tax_minor: 0 },
] as const;
