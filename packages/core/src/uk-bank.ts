/*
 * UK bank transfer details (F11): account name, sort code and account number, stored as one
 * payment handle in the form "00-00-00 00000000 Account name". UK banks pay by these three, not
 * by IBAN, and many banking apps share them as a block of "Label: value" lines.
 */

export interface UkBankDetails {
  readonly name: string;
  /** "00-00-00". */
  readonly sortCode: string;
  /** Eight digits. */
  readonly account: string;
}

/** Letters, digits, spaces and the marks UK account names use. No line breaks. */
const NAME = /^[\p{L}\p{N}][\p{L}\p{N} .,'&/()-]*$/u;
const STORED = /^(\d{2}-\d{2}-\d{2}) (\d{8}) (.+)$/u;

/** Six digits from "00-00-00", "00 00 00" or "000000"; null otherwise. */
export function cleanSortCode(raw: string): string | null {
  const digits = raw.replace(/[\s-]/g, '');
  if (!/^\d{6}$/.test(digits)) return null;
  return `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`;
}

/** Eight digits, with spaces and dashes dropped. A seven-digit number gets its leading zero. */
export function cleanAccountNumber(raw: string): string | null {
  const digits = raw.replace(/[\s-]/g, '');
  if (/^\d{8}$/.test(digits)) return digits;
  return /^\d{7}$/.test(digits) ? `0${digits}` : null;
}

/** One line, single spaces. */
function cleanName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

/** Which part is wrong, for the field to point at. */
export type UkBankProblem = 'name' | 'sortCode' | 'account';

/** The stored form of the three parts, or the first part that is not valid. */
export function ukBankValue(
  parts: UkBankDetails,
): { ok: true; value: string } | { ok: false; field: UkBankProblem } {
  const name = cleanName(parts.name);
  if (!NAME.test(name)) return { ok: false, field: 'name' };
  const sortCode = cleanSortCode(parts.sortCode);
  if (sortCode === null) return { ok: false, field: 'sortCode' };
  const account = cleanAccountNumber(parts.account);
  if (account === null) return { ok: false, field: 'account' };
  return { ok: true, value: `${sortCode} ${account} ${name}` };
}

/** The three parts of a stored value, or null when it is not one. */
export function readUkBank(value: string): UkBankDetails | null {
  const m = STORED.exec(value);
  if (m === null || !NAME.test(m[3]!)) return null;
  return { sortCode: m[1]!, account: m[2]!, name: m[3]! };
}

/** What a pasted block of bank details held: any of the parts, and an IBAN. */
export interface PastedBankDetails {
  name?: string;
  sortCode?: string;
  account?: string;
  /** Compact and upper case; not yet checked. */
  iban?: string;
}

const LABELS: readonly [RegExp, keyof PastedBankDetails][] = [
  [/^(account|payee|beneficiary)?\s*name$/i, 'name'],
  [/^sort\s*code$/i, 'sortCode'],
  [/^(account\s*(number|no\.?)|acc(ount)?\s*no\.?)$/i, 'account'],
  [/^iban$/i, 'iban'],
];

/** "Here are my account details: A Name" puts the name after a greeting. */
const GREETING = /\bdetails$/i;

/**
 * The lines of a pasted block, with a name on the line after "…details:" joined onto it. Plain
 * string steps, no regular expression over the whole text (CodeQL: polynomial regex).
 */
function bankLines(text: string): string[] {
  const lines = text.split('\n').map((line) => line.trim());
  const out: string[] = [];
  for (const line of lines) {
    const last = out.length - 1;
    const prev = out[last];
    if (
      prev !== undefined &&
      prev.endsWith(':') &&
      GREETING.test(prev.slice(0, -1).trim()) &&
      line !== '' &&
      !line.includes(':')
    ) {
      out[last] = `${prev} ${line}`;
    } else {
      out.push(line);
    }
  }
  return out;
}

/**
 * Read a block of "Label: value" lines, as banking apps share them ("Account name: …",
 * "Sort code: …", "Account number: …", "IBAN: …"), or with the name after a greeting ("Here are
 * my account details: A Name", or the name on the next line). Lines it does not know, such as BIC, are skipped. Returns null
 * when no line was understood.
 */
export function parseBankDetails(text: string): PastedBankDetails | null {
  const found: PastedBankDetails = {};
  for (const line of bankLines(text)) {
    const at = line.indexOf(':');
    if (at < 0) continue;
    const label = line.slice(0, at).trim();
    const raw = line.slice(at + 1).trim();
    if (raw === '') continue;
    const key = LABELS.find(([re]) => re.test(label))?.[1];
    if (key === undefined) {
      // A labelled name wins over the greeting form.
      if (GREETING.test(label) && found.name === undefined) found.name = cleanName(raw);
      continue;
    }
    if (key === 'name') found.name = cleanName(raw);
    else if (key === 'sortCode') found.sortCode = cleanSortCode(raw) ?? raw;
    else if (key === 'account') found.account = cleanAccountNumber(raw) ?? raw;
    else found.iban = raw.replace(/\s/g, '').toUpperCase();
  }
  return Object.keys(found).length === 0 ? null : found;
}

/** The block to copy, in the same "Label: value" form banking apps read. */
export function ukBankText(details: UkBankDetails, iban?: string): string {
  const lines = [
    `Account name: ${details.name}`,
    `Sort code: ${details.sortCode}`,
    `Account number: ${details.account}`,
  ];
  if (iban !== undefined) lines.push(`IBAN: ${iban}`);
  return lines.join('\n');
}
