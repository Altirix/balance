import {
  attachCoupon,
  currencyExponent,
  inferTaxCodes,
  inferTaxMode,
  isCurrencyCode,
  normalizeTaxCode,
  normalizeTaxRate,
  outlierItemIndexes,
  parseDecimalMinor,
  scanTaxWarnings,
} from '@balance/core';
import {
  MAX_ITEM_LABEL_LENGTH,
  MAX_MINOR_AMOUNT,
  MAX_RECEIPT_TAX_GROUPS,
  SCAN_MAX_ITEM_COUNT,
  SCAN_MAX_ITEMS,
  SCAN_MAX_QUANTITY,
  SCAN_MAX_WARNINGS,
  ScanDraft,
  ScanModelOutput,
  hasForbiddenChars,
  normalizeLabel,
  type ScanDraftItem,
  type ScanDraftTaxGroup,
  type ScanModelTaxRow,
  type ScanWarning,
} from '@balance/schema';

/*
 * From the text that the model returned to a draft. Everything here treats the text as
 * hostile. It is parsed as data, checked by a strict schema, cleaned, and read with integer maths.
 * Nothing in it is ever run, fetched, or sent anywhere. The draft only goes back to the user.
 */

/** Most JSON object starts that `extractJsonObject` tries before it gives up. */
const MAX_OBJECT_TRIES = 8;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Index of the `}` that closes the `{` at `start`, or -1. Aware of strings and escapes. */
function closingBrace(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i += 1;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * The JSON object in the answer of a model. Tries the whole text first. If that is not an
 * object (a model that wrote a sentence or a code fence around it), it takes the first balanced
 * `{ ... }` that parses. Only the first object is used: later ones are ignored. Returns undefined
 * when there is none. The input is bounded by the response cap of the runtime adapter.
 */
export function extractJsonObject(text: string): Record<string, unknown> | undefined {
  try {
    const whole: unknown = JSON.parse(text.trim());
    if (isPlainObject(whole)) return whole;
  } catch {
    // Not pure JSON. Look for an object inside the text.
  }
  let start = text.indexOf('{');
  for (let tries = 0; start >= 0 && tries < MAX_OBJECT_TRIES; tries += 1) {
    const end = closingBrace(text, start);
    if (end < 0) return undefined;
    try {
      const found: unknown = JSON.parse(text.slice(start, end + 1));
      if (isPlainObject(found)) return found;
    } catch {
      // Not JSON. Try the next opening brace.
    }
    start = text.indexOf('{', start + 1);
  }
  return undefined;
}

/** The model output of an answer, or null when the answer is no JSON object or breaks the schema. */
export function parseModelOutput(answer: string): ScanModelOutput | null {
  const object = extractJsonObject(answer);
  if (object === undefined) return null;
  const parsed = ScanModelOutput.safeParse(object);
  return parsed.success ? parsed.data : null;
}

/** Invisible filler letters that the schema text rules also refuse. */
const INVISIBLE_LETTERS = new Set([0x034f, 0x115f, 0x1160, 0x3164, 0xffa0]);
const FORMAT_CHAR = /^\p{Cf}$/u;

/**
 * Makes display text of text from the model: no control characters, no lone surrogates, no format
 * characters (bidi overrides, zero width characters), white space as single spaces, NFC, at most
 * `max` characters. A result never trips `hasForbiddenChars`, so it can be saved as a label.
 */
export function cleanText(text: string, max: number = MAX_ITEM_LABEL_LENGTH): string {
  let out = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp >= 0xd800 && cp <= 0xdfff) continue; // lone surrogate
    if (cp < 0x20 || (cp >= 0x7f && cp <= 0x9f) || cp === 0x2028 || cp === 0x2029) {
      out += ' ';
      continue;
    }
    if (INVISIBLE_LETTERS.has(cp) || FORMAT_CHAR.test(ch)) continue;
    out += ch;
  }
  const clean = Array.from(normalizeLabel(out)).slice(0, max).join('').trimEnd();
  // Belt and braces: a rule of the schema text check that this function missed.
  return hasForbiddenChars(clean, false) ? '' : clean;
}

type Amount = { kind: 'absent' } | { kind: 'invalid' } | { kind: 'ok'; minor: number };

/** One comma and one or two digits after it: a decimal comma, as in `12,50`. */
const DECIMAL_COMMA = /^-?\d+,\d{1,2}$/;

/**
 * Reads an amount of the model output into minor units of a currency with `exponent` digits, by
 * integer maths (`parseDecimalMinor`). A JSON number is turned back into its shortest text first,
 * so the digits are the ones that the model wrote. Text that is not a plain decimal is invalid.
 */
export function readAmount(value: string | number | null | undefined, exponent: number): Amount {
  if (value === null || value === undefined) return { kind: 'absent' };
  let text: string;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { kind: 'invalid' };
    text = String(value);
    if (/[eE]/.test(text)) return { kind: 'invalid' };
  } else {
    text = value.trim();
    if (text === '') return { kind: 'absent' };
    if (DECIMAL_COMMA.test(text)) text = text.replace(',', '.');
  }
  const result = parseDecimalMinor(text, exponent);
  return result.ok ? { kind: 'ok', minor: result.value } : { kind: 'invalid' };
}

/** A whole quantity from 1 to `SCAN_MAX_QUANTITY`, or null. Absent counts as 1. */
function readQuantity(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return 1;
  let n: number;
  if (typeof value === 'number') n = value;
  else if (/^\d{1,3}(?:\.0+)?$/.test(value.trim())) n = Number(value.trim());
  else return null;
  return Number.isInteger(n) && n >= 1 && n <= SCAN_MAX_QUANTITY ? n : null;
}

/** A printed count of items, 0 to `SCAN_MAX_ITEM_COUNT`, or null. */
function readCount(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const text = typeof value === 'number' ? String(value) : value.trim();
  if (!/^\d{1,5}$/.test(text)) return null;
  const n = Number(text);
  return n <= SCAN_MAX_ITEM_COUNT ? n : null;
}

/**
 * The tax summary rows of the model as draft groups (04 section 3.11): clean code and rate,
 * amounts read like the others, net told from gross minus tax when only those are printed. A row
 * with no usable code, or with neither rate nor tax, is dropped. Each code once, at most
 * `MAX_RECEIPT_TAX_GROUPS`.
 */
type ModelValue = string | number | null | undefined;

/** One tax summary row as a draft group, or null when it has no rate and no tax. */
function taxRowGroup(
  row: ScanModelTaxRow,
  code: string,
  amount: (value: ModelValue) => number | null,
): ScanDraftTaxGroup | null {
  const rate = normalizeTaxRate(row.rate ?? null);
  const tax = amount(row.tax);
  const gross = amount(row.gross);
  const printedNet = amount(row.net);
  const net =
    printedNet === null && gross !== null && tax !== null && gross >= tax
      ? gross - tax
      : printedNet;
  if (rate === null && tax === null) return null;
  return {
    code,
    ...(rate === null ? {} : { rate }),
    ...(net === null ? {} : { net_minor: net }),
    ...(tax === null ? {} : { tax_minor: tax }),
  };
}

function readTaxRows(
  rows: readonly ScanModelTaxRow[],
  exponent: number,
  warnings: ScanWarning[],
): ScanDraftTaxGroup[] {
  const groups: ScanDraftTaxGroup[] = [];
  const amount = (value: ModelValue): number | null => {
    const read = readAmount(value, exponent);
    if (read.kind === 'ok' && read.minor >= 0) return read.minor;
    if (read.kind !== 'absent') warnings.push({ code: 'amount_invalid', field: 'tax' });
    return null;
  };
  for (const row of rows) {
    if (groups.length >= MAX_RECEIPT_TAX_GROUPS) break;
    const code = normalizeTaxCode(row.code ?? null);
    if (code === null || groups.some((g) => g.code === code)) continue;
    const group = taxRowGroup(row, code, amount);
    if (group !== null) groups.push(group);
  }
  return groups;
}

/** The draft and the warnings of one scan. */
export interface BuiltDraft {
  draft: ScanDraft;
  warnings: ScanWarning[];
  /** With OCR lines sent: for each draft item, the OCR line numbers it came from. */
  itemLines?: number[][];
}

/**
 * Builds the draft from a model output. Never throws on bad values: an amount that cannot be read
 * becomes a warning, so the user can fix it in the review. The sum check is also only a warning.
 *
 * - Currency: the guess of the model when it is a known code, else the group currency.
 * - Item line: `line_price` when it reads, else unit price times quantity, else 0 with a warning.
 * - A negative item line right after an item is a coupon of that item (`coupon_minor`) when it
 *   fits (`attachCoupon`); any other negative line leaves the list and adds to `discount_minor`.
 * - Items over `SCAN_MAX_ITEMS` are dropped with a warning.
 * - With `ocrCount` OCR lines sent: the line numbers the model named for each item (a coupon's
 *   go to its item), without numbers past the lines sent, as `itemLines`.
 * - A line at least `SCAN_OUTLIER_FACTOR` times the median of the other lines gets a warning.
 * - Sum check: items plus service, tip, and (unless included) tax, minus discount, against the total.
 * - `tax_included`: told by the sums (`inferTaxMode`), else the model's answer, else absent with a
 *   warning. A total that is the total before tax becomes that total plus the tax.
 * - Tax data (04 section 3.11): line codes, the summary as `tax_groups`, a coupon line put on the
 *   item just before it, a missing code told from the summary, then the checks of
 *   `scanTaxWarnings`. Printed item count and savings are kept for the checks.
 *
 * Returns null only when the built draft breaks the draft schema, which no input should cause.
 */
/** The currency of the draft: the model's guess when it is a known code, else the group's. */
function readCurrency(output: ScanModelOutput, baseCurrency: string, warnings: ScanWarning[]) {
  const guess = typeof output.currency === 'string' ? output.currency.trim().toUpperCase() : '';
  if (!/^[A-Z]{3}$/.test(guess) || !isCurrencyCode(guess)) {
    warnings.push({ code: 'currency_unknown' });
    return baseCurrency;
  }
  if (guess !== baseCurrency) warnings.push({ code: 'currency_differs' });
  return guess;
}

type ModelItem = ScanModelOutput['items'][number];

/**
 * The line and unit amounts of an item: `line_price` when it reads, else unit price times
 * quantity. A unit price that does not match the line is not kept.
 */
function itemAmounts(
  raw: ModelItem,
  quantity: number,
  exponent: number,
): { lineMinor: number | null; unitMinor: number | null } {
  const unit = readAmount(raw.unit_price, exponent);
  const line = readAmount(raw.line_price, exponent);
  let lineMinor: number | null = null;
  if (line.kind === 'ok') lineMinor = line.minor;
  else if (unit.kind === 'ok') {
    const product = unit.minor * quantity;
    // `unit.minor` is at most MAX_MINOR_AMOUNT and `quantity` at most 99: the product is exact.
    lineMinor = Math.abs(product) <= MAX_MINOR_AMOUNT ? product : null;
  }
  const unitMinor = unit.kind === 'ok' && unit.minor >= 0 ? unit.minor : null;
  // A unit price that does not match the line is not kept: the line is what the user splits.
  const matches = unitMinor === null || lineMinor === null || unitMinor * quantity === lineMinor;
  return { lineMinor, unitMinor: matches ? unitMinor : null };
}

/** The item list as the model lines are read, with the discount from negative lines. */
interface ItemsRead {
  items: ScanDraftItem[];
  /** For each item, the OCR line numbers the model named, below the count of lines sent. */
  lines: number[][];
  discount: number;
  /** True while the last model line was a kept item or a coupon put on it. */
  lastWasItem: boolean;
}

/**
 * A negative line. A coupon prints as a negative line right after its item: it goes with that
 * item, so whoever takes the item gets it. Other negative lines reduce the bill, like a discount.
 */
function addNegativeLine(
  read: ItemsRead,
  minor: number,
  code: string | null,
  lines: readonly number[],
  warnings: ScanWarning[],
): void {
  const at = read.items.length - 1;
  const last = read.items[at];
  const attached = read.lastWasItem && last !== undefined ? attachCoupon(last, minor, code) : null;
  if (attached !== null) {
    const { tax_code: lastCode, ...rest } = attached;
    read.items[at] = {
      ...rest,
      ...(lastCode === null || lastCode === undefined ? {} : { tax_code: lastCode }),
    };
    read.lines[at] = [...new Set([...(read.lines[at] ?? []), ...lines])];
    return;
  }
  read.discount += minor;
  warnings.push({ code: 'item_negative_as_discount' });
  read.lastWasItem = false;
}

/** Reads one model line into the item list. */
function addModelLine(
  read: ItemsRead,
  raw: ModelItem,
  exponent: number,
  ocrCount: number,
  warnings: ScanWarning[],
): void {
  const at = read.items.length;
  const quantityRead = readQuantity(raw.quantity);
  const quantity = quantityRead ?? 1;
  if (quantityRead === null) warnings.push({ code: 'quantity_not_whole', index: at });
  const { lineMinor, unitMinor } = itemAmounts(raw, quantity, exponent);
  const code = normalizeTaxCode(raw.tax_code ?? null);
  // A line number past the lines sent is a mistake of the model: it is dropped.
  const lines = (raw.lines ?? []).filter((n) => n < ocrCount);
  if (lineMinor !== null && lineMinor < 0) {
    addNegativeLine(read, -lineMinor, code, lines, warnings);
    return;
  }
  if (lineMinor === null) warnings.push({ code: 'item_price_invalid', index: at });
  const name = cleanText(raw.name);
  if (name === '') warnings.push({ code: 'item_name_missing', index: at });
  read.items.push({
    name,
    quantity,
    unit_minor: unitMinor,
    line_minor: lineMinor ?? 0,
    ...(code === null ? {} : { tax_code: code }),
  });
  read.lines.push([...new Set(lines)]);
  read.lastWasItem = true;
}

/** The items of the model output, at most `SCAN_MAX_ITEMS`, with the warnings on them. */
function readItems(
  output: ScanModelOutput,
  exponent: number,
  ocrCount: number,
  warnings: ScanWarning[],
): ItemsRead {
  const read: ItemsRead = { items: [], lines: [], discount: 0, lastWasItem: false };
  let truncated = false;
  for (const raw of output.items) {
    if (read.items.length >= SCAN_MAX_ITEMS) {
      truncated = true;
      break;
    }
    addModelLine(read, raw, exponent, ocrCount, warnings);
  }
  if (truncated) warnings.push({ code: 'items_truncated' });
  // One line far above the others is a hint to check it, even when the total matches (M5 review, U11).
  for (const index of outlierItemIndexes(read.items.map((item) => item.line_minor))) {
    warnings.push({ code: 'item_amount_outlier', index });
  }
  return read;
}

/** Puts the tax codes told from the summary on the items that had none. */
function addInferredCodes(
  items: ScanDraftItem[],
  taxGroups: readonly ScanDraftTaxGroup[],
  taxIncluded: boolean | undefined,
  warnings: ScanWarning[],
): void {
  if (taxGroups.length === 0) return;
  const { codes, inferred } = inferTaxCodes(items, taxGroups, taxIncluded === true);
  for (const index of inferred) {
    const code = codes[index];
    const item = items[index];
    if (code === null || code === undefined || item === undefined) continue;
    items[index] = { ...item, tax_code: code };
    warnings.push({ code: 'tax_code_inferred', index });
  }
}

/** The warning when the total is missing or does not match the sum. */
function totalWarning(
  total: number | null,
  sum: number,
  warnings: readonly ScanWarning[],
): ScanWarning | null {
  if (total === null) {
    const unreadable = warnings.some((w) => w.code === 'amount_invalid' && w.field === 'total');
    return unreadable ? null : { code: 'total_missing' };
  }
  if (sum === total) return null;
  // A hostile receipt can push the difference past the money range (M5 review, U10). The warning
  // stays, without the number, so the job answer still passes `ScanJobResponse`.
  const difference = total - sum;
  return Number.isSafeInteger(difference) && Math.abs(difference) <= MAX_MINOR_AMOUNT
    ? { code: 'total_mismatch', difference_minor: difference }
    : { code: 'total_mismatch' };
}

/** The amounts outside the item lines: tax, service, tip, extra discount, total, and the counts. */
function readSides(
  output: ScanModelOutput,
  exponent: number,
  taxGroups: readonly ScanDraftTaxGroup[],
  warnings: ScanWarning[],
) {
  /** Tax, tip, discount: absent is 0, unreadable or negative is 0 with a warning. */
  const side = (
    value: ModelValue,
    field: 'tax' | 'service' | 'tip' | 'discount' | 'total',
  ): number | null => {
    const read = readAmount(value, exponent);
    if (read.kind === 'absent') return null;
    if (read.kind === 'invalid' || read.minor < 0) {
      warnings.push({ code: 'amount_invalid', field });
      return null;
    }
    return read.minor;
  };
  const groupTax = taxGroups.reduce((n, g) => n + (g.tax_minor ?? 0), 0);
  const tax = side(output.tax, 'tax') ?? (groupTax <= MAX_MINOR_AMOUNT ? groupTax : 0);
  const service = side(output.service, 'service') ?? 0;
  const tip = side(output.tip, 'tip') ?? 0;
  // A discount may be written as a negative number. Its size is what counts.
  const discountRead = readAmount(output.discount, exponent);
  const discount = discountRead.kind === 'ok' ? Math.abs(discountRead.minor) : 0;
  if (discountRead.kind === 'invalid') {
    warnings.push({ code: 'amount_invalid', field: 'discount' });
  }
  const total = side(output.total, 'total');
  const itemCount = readCount(output.item_count ?? null);
  const savingsRead = readAmount(output.savings, exponent);
  const savings = savingsRead.kind === 'ok' ? Math.abs(savingsRead.minor) : null;
  return { tax, service, tip, discount, total, itemCount, savings };
}

export function buildDraft(
  output: ScanModelOutput,
  baseCurrency: string,
  ocrCount = 0,
): BuiltDraft | null {
  const warnings: ScanWarning[] = [];
  const currency = readCurrency(output, baseCurrency, warnings);
  const exponent = currencyExponent(currency);
  const read = readItems(output, exponent, ocrCount, warnings);
  const { items, discount: lineDiscount } = read;
  const taxGroups = readTaxRows(output.tax_summary ?? [], exponent, warnings);
  const sides = readSides(output, exponent, taxGroups, warnings);
  const { tax, service, tip, itemCount, savings } = sides;
  const discount = lineDiscount + sides.discount;

  if (items.length === 0) warnings.push({ code: 'no_items' });
  // The sums decide whether the prices hold the tax, then the model (04 section 3.11).
  const lines = items.reduce((n, item) => n + item.line_minor - (item.coupon_minor ?? 0), 0);
  const base = lines + service + tip - discount;
  const nets = taxGroups.every((g) => g.net_minor !== undefined)
    ? taxGroups.map((g) => g.net_minor ?? 0)
    : null;
  const mode = inferTaxMode({
    lines,
    base,
    tax,
    total: sides.total,
    groupNets: nets,
    stated: output.tax_included,
  });
  const taxIncluded = mode.taxIncluded;
  const total = mode.total;
  if (mode.totalExcludesTax) warnings.push({ code: 'total_excludes_tax' });
  addInferredCodes(items, taxGroups, taxIncluded, warnings);
  const mismatch = totalWarning(total, taxIncluded === true ? base : base + tax, warnings);
  if (mismatch !== null) warnings.push(mismatch);
  if (taxIncluded === undefined && tax > 0) warnings.push({ code: 'tax_included_unknown' });

  const draft = ScanDraft.safeParse({
    currency,
    items,
    tax_minor: tax,
    ...(taxIncluded === undefined ? {} : { tax_included: taxIncluded }),
    ...(service > 0 ? { service_minor: service } : {}),
    tip_minor: tip,
    discount_minor: discount,
    total_minor: total,
    ...(taxGroups.length > 0 ? { tax_groups: taxGroups } : {}),
    ...(itemCount === null ? {} : { item_count: itemCount }),
    ...(savings === null || savings > MAX_MINOR_AMOUNT ? {} : { savings_minor: savings }),
  });
  if (!draft.success) return null;
  warnings.push(...scanTaxWarnings(draft.data));
  return {
    draft: draft.data,
    warnings: warnings.slice(0, SCAN_MAX_WARNINGS),
    ...(ocrCount > 0 ? { itemLines: read.lines } : {}),
  };
}
