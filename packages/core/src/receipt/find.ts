import { distance } from './names';

/*
 * Finds an item of a receipt by the words a person types, where the receipt prints a shorthand:
 * "chicken breast" finds CHKN BRST. Used on one receipt and by the expense search. Pure.
 */

/** Lower case with accents removed, so "Café" and "cafe" are the same. */
export function foldText(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

/** The shortest print that can stand for a longer word: "tom", not "to". */
const SHORT_MIN = 3;
/** Shorter words are not compared for misreads: "milk" and "silk" are one letter apart. */
const MISREAD_MIN = 5;

const SCORE = { whole: 5, start: 4, short: 3, inside: 2, typing: 1 } as const;

const partsOf = (text: string) => text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const hasVowel = (text: string) => /[aeiou]/.test(text);

/** The letters of `long` left out to write `short`, or null when `short` is not made of them. */
function leftOut(short: string, long: string): string | null {
  let out = '';
  let at = 0;
  for (let i = 0; i < long.length; i += 1) {
    const letter = long.charAt(i);
    if (letter === short[at]) at += 1;
    // One of a double letter, or the c of ck, is no loss.
    else if (letter !== long[i - 1] && !(letter === 'c' && long[i + 1] === 'k')) out += letter;
  }
  return at === short.length ? out : null;
}

/**
 * Whether a receipt may print `short` for `long`: its start (choc), its letters without vowels
 * (chkn, brst), or a start and then such letters (toms, yogrt). "best" is not short for "breast":
 * a print that keeps a vowel later on has dropped no consonants.
 */
export function isShortFor(short: string, long: string): boolean {
  if (short.length < SHORT_MIN || short.length >= long.length || short[0] !== long[0]) return false;
  let same = 1;
  while (same < short.length && short[same] === long[same]) same += 1;
  const rest = short.slice(same);
  if (rest === '') return true;
  const dropped = leftOut(rest, long.slice(same));
  if (dropped === null) return false;
  if (!/[^aeiou]/.test(dropped)) return true;
  return !hasVowel(rest) && (same >= SHORT_MIN || !hasVowel(short.slice(1)));
}

/** Whether `typed` is on its way to a word that `print` is short for: "chick" for CHKN. */
function isTypingFor(typed: string, print: string): boolean {
  for (let end = SHORT_MIN; end < print.length; end += 1) {
    if (print[end - 1] === typed.at(-1) && isShortFor(print.slice(0, end), typed)) return true;
  }
  return false;
}

function partScore(word: string, part: string): number {
  if (part === word) return SCORE.whole;
  if (part.startsWith(word)) return SCORE.start;
  // Someone may type the shorthand itself, for an item saved in full.
  const typedShort = !hasVowel(word.slice(1)) && isShortFor(word, part);
  if (typedShort || isShortFor(part, word)) return SCORE.short;
  return isTypingFor(word, part) ? SCORE.typing : 0;
}

/** How well a folded name has a folded word; 0 when it does not. */
function wordScore(word: string, name: string): number {
  const parts = partsOf(name);
  const best = Math.max(0, ...parts.map((part) => partScore(word, part)));
  const inside = name.includes(word) || parts.join('').includes(word);
  return inside ? Math.max(best, SCORE.inside) : best;
}

/**
 * Whether an item name has the text, or every word of it, as itself or in shorthand. Short words
 * must be there as typed.
 */
export function itemHasText(name: string, text: string): boolean {
  const folded = foldText(name);
  const typed = foldText(text).trim();
  if (folded.includes(typed)) return true;
  return typed
    .split(/\s+/)
    .every((word) =>
      word.length < SHORT_MIN ? folded.includes(word) : wordScore(word, folded) > 0,
    );
}

/** The item that made a search find its receipt: one with every word, else with any; -1 for none. */
export function itemWithWords(names: readonly string[], text: string): number {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return -1;
  const all = names.findIndex((name) => words.every((word) => itemHasText(name, word)));
  return all !== -1 ? all : names.findIndex((name) => words.some((w) => itemHasText(name, w)));
}

function isMisread(word: string, part: string): boolean {
  if (Math.min(word.length, part.length) < MISREAD_MIN) return false;
  return distance(word, part) <= (word.length >= 8 ? 2 : 1);
}

export interface FindableItem {
  name: string;
  /** As it shows, so a figure read off the paper finds it too. */
  price: string;
}

/**
 * The places in `items` of those a search finds, the best first. Every word must be in the name
 * or the price. Only when nothing has them do names a letter or two off count (an OCR misread).
 */
export function findItems(items: readonly FindableItem[], query: string): number[] {
  const words = foldText(query)
    .split(/\s+/)
    .flatMap((word) => (/\d/.test(word) ? [word] : partsOf(word)));
  if (words.length === 0) return [];
  const names = items.map((item) => foldText(item.name));
  const joined = words.join('');
  const scoreOf = (name: string, at: number) => {
    const scores = words.map((word) => {
      const priced = /\d/.test(word) && foldText(items[at]?.price ?? '').includes(word);
      return Math.max(wordScore(word, name), priced ? SCORE.short : 0);
    });
    if (scores.every((score) => score > 0)) return scores.reduce((sum, score) => sum + score, 0);
    // Words a receipt runs together: CHKNBRST, but not CHKN, which has only the first of them.
    const together = partsOf(name).filter((part) => part.at(-1) === joined.at(-1));
    return words.length > 1 ? Math.max(0, ...together.map((p) => partScore(joined, p))) : 0;
  };
  const found = names
    .map((name, at) => ({ at, score: scoreOf(name, at) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.at - b.at)
    .map(({ at }) => at);
  if (found.length > 0) return found;
  return names.flatMap((name, at) => {
    const parts = partsOf(name);
    const close = (word: string) =>
      wordScore(word, name) > 0 || parts.some((part) => isMisread(word, part));
    return words.every(close) ? [at] : [];
  });
}
