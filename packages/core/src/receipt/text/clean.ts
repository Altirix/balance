import { MAX_ITEM_LABEL_LENGTH, hasForbiddenChars, normalizeLabel } from '@balance/schema';

/*
 * Text clean up of OCR text. Same rules as the server scan (`cleanText` in apps/api/src/scan):
 * no control characters, no lone surrogates, no format characters (bidi overrides, zero width),
 * white space as single spaces, NFC. One pass over the text, so the time is linear.
 */

/** Invisible filler letters that the schema text rules also refuse. */
const INVISIBLE_LETTERS = new Set([0x034f, 0x115f, 0x1160, 0x3164, 0xffa0]);
const FORMAT_CHAR = /^\p{Cf}$/u;

/** Dash and minus signs that OCR gives for `-`. */
const DASHES = new Set([0x2010, 0x2011, 0x2012, 0x2013, 0x2014, 0x2212, 0xfe63, 0xff0d]);

/**
 * One OCR line as safe one-line text: control and format characters gone, dashes as `-`,
 * full-width digits and signs as ASCII, white space as single spaces, NFC, at most `max`
 * characters (code points). Never throws.
 */
export function cleanLine(text: string, max: number): string {
  let out = '';
  let count = 0;
  for (const ch of text) {
    if (count >= max) break;
    count += 1;
    out += cleanChar(ch);
  }
  return normalizeLabel(out);
}

/** One character of a line as it is kept: a space, a dash, ASCII, nothing, or itself. */
function cleanChar(ch: string): string {
  const cp = ch.codePointAt(0) ?? 0;
  if (cp >= 0xd800 && cp <= 0xdfff) return ''; // lone surrogate
  if (cp < 0x20 || (cp >= 0x7f && cp <= 0x9f) || cp === 0x2028 || cp === 0x2029) return ' ';
  if (INVISIBLE_LETTERS.has(cp)) return '';
  if (DASHES.has(cp)) return '-';
  // Full-width ASCII forms (digits, letters, signs) as ASCII.
  if (cp >= 0xff01 && cp <= 0xff5e && cp !== 0xffe5) return String.fromCharCode(cp - 0xfee0);
  if (cp > 0x7f && FORMAT_CHAR.test(ch)) return '';
  return ch;
}

/** Item name as display text: at most the label length, and never forbidden characters. */
export function cleanName(text: string): string {
  const clean = Array.from(normalizeLabel(text)).slice(0, MAX_ITEM_LABEL_LENGTH).join('').trim();
  return hasForbiddenChars(clean, false) ? '' : clean;
}
