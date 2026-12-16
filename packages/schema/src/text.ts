/**
 * Text checks for user-written display text (M1 security review, F6 and F8).
 * Every function here is linear in the input length and uses no backtracking pattern.
 * Callers bound the length before they call these.
 */

/** Zero width non-joiner. Needed between letters of Persian, Indic, and other scripts. */
const ZWNJ = 0x200c;
/** Zero width joiner. Needed in emoji sequences and in some scripts. */
const ZWJ = 0x200d;
/** Variation selector 16: emoji presentation. */
const VS16 = 0xfe0f;
/** Waving black flag: base of the subdivision flag tag sequences (England, Scotland, Wales). */
const BLACK_FLAG = 0x1f3f4;

const FORMAT_CHAR = /^\p{Cf}$/u;
const PICTOGRAPHIC = /^\p{Extended_Pictographic}$/u;
const LETTER_OR_MARK = /^[\p{L}\p{M}]$/u;
/** Scripts in which ZWNJ and ZWJ change how letters join, so they are visible in effect. */
const JOINING_SCRIPT =
  /^[\p{scx=Arab}\p{scx=Syrc}\p{scx=Nkoo}\p{scx=Mong}\p{scx=Deva}\p{scx=Beng}\p{scx=Guru}\p{scx=Gujr}\p{scx=Orya}\p{scx=Taml}\p{scx=Telu}\p{scx=Knda}\p{scx=Mlym}\p{scx=Sinh}\p{scx=Khmr}\p{scx=Mymr}]$/u;

/** Characters that render as nothing and are not in category Cf (Hangul fillers, CGJ). */
const INVISIBLE_LETTERS = new Set([0x034f, 0x115f, 0x1160, 0x3164, 0xffa0]);

/** True when the text has no lone surrogate, so it is valid UTF-16 and encodes to UTF-8 (F6). */
export function isWellFormedText(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      i++;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false;
    }
  }
  return true;
}

function isPictographic(cp: number | undefined): boolean {
  return cp !== undefined && PICTOGRAPHIC.test(String.fromCodePoint(cp));
}

function isEmojiJoinBase(cp: number | undefined): boolean {
  return (
    cp !== undefined && (cp === VS16 || (cp >= 0x1f3fb && cp <= 0x1f3ff) || isPictographic(cp))
  );
}

function isJoiningLetter(cp: number | undefined): boolean {
  if (cp === undefined) return false;
  const ch = String.fromCodePoint(cp);
  return LETTER_OR_MARK.test(ch) && JOINING_SCRIPT.test(ch);
}

function isTag(cp: number | undefined): boolean {
  return cp !== undefined && cp >= 0xe0020 && cp <= 0xe007f;
}

/** True when a format character at `i` is allowed in its context. */
function allowedFormatChar(cps: readonly number[], i: number): boolean {
  const cp = cps[i];
  const prev = cps[i - 1];
  const next = cps[i + 1];
  if (cp === ZWJ && isEmojiJoinBase(prev) && isPictographic(next)) return true;
  if ((cp === ZWNJ || cp === ZWJ) && isJoiningLetter(prev) && isJoiningLetter(next)) return true;
  if (isTag(cp) && (prev === BLACK_FLAG || isTag(prev))) return true;
  return false;
}

/**
 * True when the text has a character that is not allowed in display text (F6, F8):
 * a C0 or C1 control or DEL (line feed only when `allowLf`), NUL included; a format character
 * (Unicode category Cf: bidi embeddings, overrides and isolates, LRM and RLM, zero-width space,
 * word joiner, BOM, soft hyphen, and the rest); or an invisible filler letter.
 * Allowed in context, so that real text keeps working: ZWJ inside an emoji sequence, ZWNJ and ZWJ
 * between two letters of a script that uses them (Arabic, Persian, Indic, and others), and tag
 * characters of a subdivision flag.
 */
export function hasForbiddenChars(text: string, allowLf: boolean): boolean {
  const cps = Array.from(text, (ch) => ch.codePointAt(0) ?? 0);
  return cps.some((_, i) => forbiddenAt(cps, i, allowLf));
}

/** True when the character at `i` is not allowed in display text (see `hasForbiddenChars`). */
function forbiddenAt(cps: readonly number[], i: number, allowLf: boolean): boolean {
  const cp = cps[i] ?? 0;
  if (cp < 0x20) return !(allowLf && cp === 0x0a);
  if (cp < 0x7f) return false;
  if (cp <= 0x9f) return true;
  if (INVISIBLE_LETTERS.has(cp)) return true;
  return FORMAT_CHAR.test(String.fromCodePoint(cp)) && !allowedFormatChar(cps, i);
}

/**
 * The text without the characters `hasForbiddenChars` refuses, and without lone surrogates, so a
 * field can drop hidden characters as they are typed or pasted instead of asking the person to
 * find them. Letters, accents, symbols and emoji stay. Tabs and other controls go (a line feed
 * stays when `allowLf`).
 */
export function stripForbiddenChars(text: string, allowLf: boolean): string {
  const cps = Array.from(text, (ch) => ch.codePointAt(0) ?? 0);
  let out = '';
  for (let i = 0; i < cps.length; i++) {
    const cp = cps[i] ?? 0;
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    if (!forbiddenAt(cps, i, allowLf)) out += String.fromCodePoint(cp);
  }
  return out;
}

/**
 * Normal form of one-line display text (F8): Unicode NFC, every run of white space (tabs and
 * no-break spaces included) as one space, no space at either end.
 */
export function normalizeLabel(text: string): string {
  return text.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

/** Normal form of a multi-line note (F8): Unicode NFC, no white space at either end. */
export function normalizeNote(text: string): string {
  return text.normalize('NFC').trim();
}
