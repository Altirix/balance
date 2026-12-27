import { foldText, isShortFor } from './find';
import { key, nameRatio } from './names';
import { BRAND_WORDS, FIXED_SHORTHAND, ITEM_WORDS, SMALL_WORDS } from './words';

/*
 * A name a person would use for a receipt's shorthand: "Chicken breast 1kg" for CHKN BRST 1KG.
 * It is only a suggestion, and the receipt's own name is kept beside it. Pure.
 */

/** The names a group gave to receipt lines before, by `printedKey` of the line. */
export type KnownNames = ReadonlyMap<string, string>;

/** One key for a printed name however it was spaced or cased. */
export const printedKey = (printed: string): string => key(printed);

/** 1KG, 500ML, 12PK, X4, 5%, 2. */
const SIZE = /^(?:x?\d+(?:\.\d+)?|\d+(?:\.\d+)?(?:kg|g|ml|cl|l|pk|pc|oz|x|%))$/;
/** A shop's stock number says nothing to a person. */
const STOCK_NUMBER = /^\d{5,}$/;
/** A start with a vowel in it ("pan", "bar") is a word of its own more often than a shorthand. */
const OPEN_START_MIN = 4;

const pluralOf = (word: string) =>
  word.endsWith('y') && !/[aeiou]y$/.test(word)
    ? `${word.slice(0, -1)}ies`
    : /(?:o|s|x|ch|sh)$/.test(word)
      ? `${word}es`
      : `${word}s`;

const PLURALS: ReadonlySet<string> = new Set([...ITEM_WORDS].map(pluralOf));

const isWord = (text: string) => ITEM_WORDS.has(text) || PLURALS.has(text);

const only = (words: readonly string[]) => (words.length === 1 ? (words[0] ?? null) : null);

const lettersOf = (word: string) => word.replace(/ck/g, 'k').replace(/(.)\1/g, '$1');
/** The consonants of a word after its first letter: a print that has them all left out vowels only. */
const bones = (word: string) =>
  word.charAt(0) +
  lettersOf(word)
    .slice(1)
    .replace(/[aeiou]/g, '');

/** The one word that `short` is with only vowels left out, or null. */
const withVowels = (short: string) =>
  only([...ITEM_WORDS].filter((word) => bones(word) === bones(short) && isShortFor(short, word)));

/**
 * The one word that `short` stands for; null for none, or for a choice of several. A word that
 * lost only vowels wins over one that was also cut short: BRD is bread, not breaded.
 */
function expanded(short: string): string | null {
  const fixed = FIXED_SHORTHAND.get(short);
  if (fixed !== undefined) return fixed;
  const whole = withVowels(short);
  if (whole !== null) return whole;
  if (short.endsWith('s')) {
    const one = short.slice(0, -1);
    const single = FIXED_SHORTHAND.get(one) ?? withVowels(one);
    if (single !== null) return pluralOf(single);
  }
  if (short.length < OPEN_START_MIN && /[aeiou]/.test(short.slice(1))) return null;
  return only([...ITEM_WORDS].filter((word) => isShortFor(short, word)));
}

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** A printed part as a word of a readable name; null when it is not known for sure. */
function wordOf(text: string): string | null {
  if (SIZE.test(text)) return text.replace(/(\d)l$/, '$1L');
  if (text === '&' || SMALL_WORDS.has(text) || isWord(text)) return text;
  return BRAND_WORDS.has(text) ? capital(text) : expanded(text);
}

const printedParts = (printed: string) =>
  foldText(printed)
    .trim()
    .split(/\s+/)
    .map((part) => part.replace(/[.,]+$/, ''))
    .filter((text) => text !== '' && !STOCK_NUMBER.test(text));

/**
 * The readable name of a printed one: the one the group used before, else worked out word by
 * word. Null when a word is not known for sure, or when the print is no shorthand.
 */
export function readableName(printed: string, known: KnownNames): string | null {
  const before = known.get(printedKey(printed));
  if (before !== undefined) return before;
  const parts = printedParts(printed);
  const words = parts.map(wordOf);
  if (words.includes(null)) return null;
  const name = words.join(' ');
  return name.toLowerCase() === parts.join(' ') ? null : capital(name);
}

/**
 * Whether a print that has no readable name still needs one: shorthand, all capitals, with a word
 * that is not known. A name printed in small letters reads well as it is.
 */
export function needsName(printed: string): boolean {
  return !/\p{Ll}/u.test(printed) && printedParts(printed).some((part) => wordOf(part) === null);
}

/** From here up, a name typed over a printed one mends a misread. */
const MENDED_FROM = 0.8;

/** Whether the letters of `short` are in `long`, in order. */
function isWithin(short: string, long: string): boolean {
  let at = 0;
  for (const letter of long) if (letter === short[at]) at += 1;
  return at === short.length;
}

/**
 * Whether a line called `name` keeps its printed name beside it. Not when the two are the same
 * but for case or spaces, nor when `name` only mends a misread (Croissant for Crolssant).
 */
export function keepsPrinted(printed: string, name: string): boolean {
  const was = key(printed);
  const now = key(name);
  if (was === '' || was === now) return false;
  return nameRatio(printed, name) < MENDED_FROM || isWithin(was, now);
}
