import { expect, it } from 'vitest';
import { en } from '../src/i18n/en';

/** Every text of the copy. A function is called with a stand-in for each value it takes. */
function textsOf(copy: unknown): string[] {
  if (typeof copy === 'string') return [copy];
  if (typeof copy === 'function') {
    try {
      return textsOf(copy('…', '…', '…', '…', '…'));
    } catch {
      return []; // Takes something other than text and numbers.
    }
  }
  return typeof copy === 'object' && copy !== null ? Object.values(copy).flatMap(textsOf) : [];
}

const texts = textsOf(en);
/** Places outside the app: the phone's own. */
const OUTSIDE = ['Home Screen'];
/** What the app calls its screens, tabs, buttons and cards: copy with no sentence in it. */
const labels = [
  ...OUTSIDE,
  ...texts.filter((text) => text.split(' ').length <= 4 && !/[.!?…]$/.test(text)),
];

/** "You can change it in Members." → "Members.": the start of each place that a sentence names. */
const placesIn = (text: string) =>
  [...text.matchAll(/[a-z] (?:in|from|under|on|open|to|tap) (?:the )?(?=[A-Z][a-z])/g)].map((m) =>
    text.slice(m.index + m[0].length),
  );

it('copy that sends people to a place names one that exists', () => {
  const places = texts.flatMap(placesIn);
  const lost = places.filter(
    (place) =>
      !labels.some((label) => place.startsWith(label) && !/^\w/.test(place.slice(label.length))),
  );

  expect(places.length).toBeGreaterThan(10);
  expect([...new Set(lost)]).toEqual([]);
});
