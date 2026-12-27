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
  isRecord,
} from '@balance/core';
import {
  ItemLabel,
  MAX_ITEM_LABEL_LENGTH,
  MAX_MINOR_AMOUNT,
  MAX_RECEIPT_TAX_GROUPS,
  SCAN_MAX_ITEM_COUNT,
  SCAN_MAX_ITEMS,
  SCAN_MAX_QUANTITY,
  SCAN_MAX_WARNINGS,
  ScanDraft,
  ScanModelOutput,
  ScanNamesModelOutput,
  hasForbiddenChars,
  normalizeLabel,
  type ScanDraftItem,
  type ScanDraftTaxGroup,
  type ScanModelTaxRow,
  type ScanWarning,
} from '@balance/schema';

// The model's text is hostile: parsed as data, checked by a strict schema, cleaned, read with
// integer maths. Nothing in it is ever run, fetched, or sent anywhere.

const MAX_OBJECT_TRIES = 8;

/** Index of the `}` that closes the `{` at `start`, or -1. */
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

/** The whole text as an object, else the first balanced `{ ... }` that parses (only the first). */
export function extractJsonObject(text: string): Record<string, unknown> | undefined {
  try {
    const whole: unknown = JSON.parse(text.trim());
    if (isRecord(whole)) return whole;
  } catch {
    // Not pure JSON.
  }
  let start = text.indexOf('{');
  for (let tries = 0; start >= 0 && tries < MAX_OBJECT_TRIES; tries += 1) {
    const end = closingBrace(text, start);
    if (end < 0) return undefined;
    try {
      const found: unknown = JSON.parse(text.slice(start, end + 1));
      if (isRecord(found)) return found;
    } catch {
      // Try the next opening brace.
    }
    start = text.indexOf('{', start + 1);
  }
  return undefined;
}

/** The model's names in the order of `printed`, cleaned; null when it did not write the JSON. */
export function readableNames(
  answer: string,
  printed: readonly string[],
): (string | null)[] | null {
  const parsed = ScanNamesModelOutput.safeParse(extractJsonObject(answer));
  if (!parsed.success) return null;
  const byLine = new Map(parsed.data.names.map(({ line, name }) => [line, name]));
  return printed.map((_, line) => ItemLabel.safeParse(byLine.get(line)).data ?? null);
}

export function parseModelOutput(answer: string): ScanModelOutput | null {
  const object = extractJsonObject(answer);
  if (object === undefined) return null;
  const parsed = ScanModelOutput.safeParse(object);
  return parsed.success ? parsed.data : null;
}

const INVISIBLE_LETTERS = new Set([0x034f, 0x115f, 0x1160, 0x3164, 0xffa0]);
const FORMAT_CHAR = /^\p{Cf}$/u;

/** Display text: no control, lone surrogate or format characters, single spaces, NFC, cut. */
export function cleanText(text: string, max: number = MAX_ITEM_LABEL_LENGTH): string {
  let out = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    if (cp < 0x20 || (cp >= 0x7f && cp <= 0x9f) || cp === 0x2028 || cp === 0x2029) {
      out += ' ';
      continue;
    }
    if (INVISIBLE_LETTERS.has(cp) || FORMAT_CHAR.test(ch)) continue;
    out += ch;
  }
  const clean = Array.from(normalizeLabel(out)).slice(0, max).join('').trimEnd();
  return hasForbiddenChars(clean, false) ? '' : clean;
}

type Amount = { kind: 'absent' } | { kind: 'invalid' } | { kind: 'ok'; minor: number };

const DECIMAL_COMMA = /^-?\d+,\d{1,2}$/;

/** An amount in minor units, by integer maths; a JSON number is read from its shortest text. */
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

/** Absent counts as 1. */
function readQuantity(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return 1;
  let n: number;
  if (typeof value === 'number') n = value;
  else if (/^\d{1,3}(?:\.0+)?$/.test(value.trim())) n = Number(value.trim());
  else return null;
  return Number.isInteger(n) && n >= 1 && n <= SCAN_MAX_QUANTITY ? n : null;
}

function readCount(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const text = typeof value === 'number' ? String(value) : value.trim();
  if (!/^\d{1,5}$/.test(text)) return null;
  const n = Number(text);
  return n <= SCAN_MAX_ITEM_COUNT ? n : null;
}

type ModelValue = string | number | null | undefined;

/** Net is gross minus tax when only those are printed. Null with no rate and no tax. */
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

export interface BuiltDraft {
  draft: ScanDraft;
  warnings: ScanWarning[];
  /** With OCR lines sent: for each draft item, the OCR line numbers it came from. */
  itemLines?: number[][];
}

/** The model's guess when it is a known code, else the group's. */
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

/** `line_price` when it reads, else unit price times quantity. */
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
    lineMinor = Math.abs(product) <= MAX_MINOR_AMOUNT ? product : null;
  }
  const unitMinor = unit.kind === 'ok' && unit.minor >= 0 ? unit.minor : null;
  // A unit price that does not match the line is not kept: the line is what the user splits.
  const matches = unitMinor === null || lineMinor === null || unitMinor * quantity === lineMinor;
  return { lineMinor, unitMinor: matches ? unitMinor : null };
}

interface ItemsRead {
  items: ScanDraftItem[];
  lines: number[][];
  discount: number;
  lastWasItem: boolean;
}

/** A coupon right after its item goes with that item; other negative lines are a discount. */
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
  // M5 review, U11: a hint even when the total matches.
  for (const index of outlierItemIndexes(read.items.map((item) => item.line_minor))) {
    warnings.push({ code: 'item_amount_outlier', index });
  }
  return read;
}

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
  // M5 review, U10: past the money range the number goes, so the answer passes `ScanJobResponse`.
  const difference = total - sum;
  return Number.isSafeInteger(difference) && Math.abs(difference) <= MAX_MINOR_AMOUNT
    ? { code: 'total_mismatch', difference_minor: difference }
    : { code: 'total_mismatch' };
}

function readSides(
  output: ScanModelOutput,
  exponent: number,
  taxGroups: readonly ScanDraftTaxGroup[],
  warnings: ScanWarning[],
) {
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

/** Bad values become warnings, never a throw. Null only when the draft breaks its schema. */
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
  // 04 section 3.11: the sums decide whether the prices hold the tax, then the model.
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
  const { taxIncluded, total } = mode;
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
