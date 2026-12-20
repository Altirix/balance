/**
 * Look-alike names (M4 security review, T17): a hostile file can add "Аlice" with a Cyrillic А,
 * which the exact name check (`DUPLICATE_NAME`) does not see. `nameSkeleton` maps such names to
 * one key so the planner can warn with `LOOKALIKE_NAME`. Steps: NFKD without marks ("José" meets
 * "Jose"), the table below, capital I to l, then 0 to o, 1 to l, rn to m, vv to w. A short table
 * of common cases, not UTS 39; used for a warning only, never to merge or refuse a name.
 */

/** Cyrillic, Greek and Armenian letters, and the Latin letter each looks like, in step. */
const LOOKALIKE_FROM = 'АВЕЅІЈКМНОРСТУХҮԚԜаеѕіјорсухүһԁԛԝӏΑΒΕΖΗΙΚΜΝΟΡΤΥΧαικνορυհոսօ';
const LOOKALIKE_TO = 'ABESIJKMHOPCTYXYQWaesijopcyxyhdqwlABEZHIKMNOPTYXaikvopuhnuo';
const LOOKALIKE = new Map(Array.from(LOOKALIKE_FROM, (ch, i) => [ch, LOOKALIKE_TO.charAt(i)]));

/** Combining marks, removed after NFKD. */
const MARKS = /\p{M}/gu;

/** The look-alike key of a name: two names with the same key look the same, or nearly. */
export function nameSkeleton(name: string): string {
  const plain = name.normalize('NFKD').replace(MARKS, '').trim();
  let out = '';
  for (const ch of plain) out += LOOKALIKE.get(ch) ?? ch;
  return out
    .replace(/I/g, 'l')
    .toLowerCase()
    .replace(/0/g, 'o')
    .replace(/1/g, 'l')
    .replace(/rn/g, 'm')
    .replace(/vv/g, 'w')
    .replace(/\s+/gu, ' ');
}
