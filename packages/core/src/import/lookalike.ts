/**
 * Look-alike names (security review M4-13, T17). A hostile import file can add a member whose
 * name looks like the name of another member but uses letters of another script ("Аlice" with a
 * Cyrillic А). The exact name check (`DUPLICATE_NAME`) does not see it. `nameSkeleton` maps such
 * names to one key, so the planner can warn with `LOOKALIKE_NAME`.
 *
 * | Step | Why |
 * |---|---|
 * | NFKD, then marks removed | Full-width and styled letters become plain; "José" and "Jose" meet. |
 * | Table of look-alike letters | Cyrillic, Greek, and Armenian letters that look like Latin ones. |
 * | Capital I to l, then lower case | "Ian" and "lan" look the same in many fonts. |
 * | 0 to o, 1 to l, rn to m, vv to w | Common tricks with Latin letters and digits. |
 *
 * It is a short table of the common cases, not the full Unicode confusable list (UTS 39). It is
 * used for a warning only: it never merges, maps, or refuses a name.
 */

/** Letters of other scripts that look like a Latin letter, with that letter. */
const LOOKALIKE: Readonly<Record<string, string>> = {
  // Cyrillic capitals.
  А: 'A',
  В: 'B',
  Е: 'E',
  Ѕ: 'S',
  І: 'I',
  Ј: 'J',
  К: 'K',
  М: 'M',
  Н: 'H',
  О: 'O',
  Р: 'P',
  С: 'C',
  Т: 'T',
  У: 'Y',
  Х: 'X',
  Ү: 'Y',
  Ԛ: 'Q',
  Ԝ: 'W',
  // Cyrillic small letters.
  а: 'a',
  е: 'e',
  ѕ: 's',
  і: 'i',
  ј: 'j',
  о: 'o',
  р: 'p',
  с: 'c',
  у: 'y',
  х: 'x',
  ү: 'y',
  һ: 'h',
  ԁ: 'd',
  ԛ: 'q',
  ԝ: 'w',
  ӏ: 'l',
  // Greek capitals.
  Α: 'A',
  Β: 'B',
  Ε: 'E',
  Ζ: 'Z',
  Η: 'H',
  Ι: 'I',
  Κ: 'K',
  Μ: 'M',
  Ν: 'N',
  Ο: 'O',
  Ρ: 'P',
  Τ: 'T',
  Υ: 'Y',
  Χ: 'X',
  // Greek small letters.
  α: 'a',
  ι: 'i',
  κ: 'k',
  ν: 'v',
  ο: 'o',
  ρ: 'p',
  υ: 'u',
  // Armenian small letters.
  հ: 'h',
  ո: 'n',
  ս: 'u',
  օ: 'o',
};

/** Combining marks, removed after NFKD. */
const MARKS = /\p{M}/gu;

/**
 * The look-alike key of a name: two names with the same key look the same, or nearly. Pure and
 * linear in the length of the name.
 */
export function nameSkeleton(name: string): string {
  const plain = name.normalize('NFKD').replace(MARKS, '').trim();
  let out = '';
  for (const ch of plain) out += LOOKALIKE[ch] ?? ch;
  return out
    .replace(/I/g, 'l')
    .toLowerCase()
    .replace(/0/g, 'o')
    .replace(/1/g, 'l')
    .replace(/rn/g, 'm')
    .replace(/vv/g, 'w')
    .replace(/\s+/gu, ' ');
}
