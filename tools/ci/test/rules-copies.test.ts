import { describe, expect, it } from 'vitest';
import { copiesIn, functionsOf, namesakesIn, offeredIn } from '../src/rules/copies';

const CORE = 'packages/core/src';
const APP = 'apps/web/src/screen.ts';

const TODAY = `export function localDate(zone: string, now: Date): string {
  const parts = formatter(zone).formatToParts(now);
  return parts.map((part) => part.value).join('-');
}`;

const functionsIn = (files: Record<string, string>) =>
  Object.entries(files).flatMap(([file, text]) => functionsOf(file, text));

describe('copiesIn', () => {
  it('finds a copy under other names, types and layout', () => {
    const copy = `const dayIn = (tz: Zone, at: Date) => {
      const bits = formatter(tz).formatToParts(at);
      return bits.map((bit) => bit.value).join('-'); };`;

    const found = copiesIn(functionsIn({ [`${CORE}/calendar.ts`]: TODAY, [APP]: copy }));

    expect(found).toEqual([[`${CORE}/calendar.ts:1 localDate`, `${APP}:1 dayIn`]]);
  });

  it.each([
    ['another literal', TODAY.replace("'-'", "'/'")],
    ['another function called', TODAY.replace('formatter(', 'utcFormatter(')],
    ['another field read', TODAY.replace('part.value', 'part.type')],
  ])('leaves two functions that differ in %s', (_what, other) => {
    expect(copiesIn(functionsIn({ [`${CORE}/calendar.ts`]: TODAY, [APP]: other }))).toEqual([]);
  });

  it('tells apart setters that differ only in the field they set', () => {
    const setters = `const setA = (a: boolean) => inputs.set((s) => ({ ...s, a }));
      const setB = (b: boolean) => inputs.set((s) => ({ ...s, b }));`;

    expect(copiesIn(functionsIn({ [APP]: setters }))).toEqual([]);
  });
});

describe('namesakesIn', () => {
  const app = 'export const addDays = (date: string, by: number) => date + by;';
  const namesakes = (files: Record<string, string>) =>
    namesakesIn(functionsIn(files), offeredIn(new Map(Object.entries(files))));

  it('finds an app function named like one a package offers, through its index files', () => {
    const files = {
      [`${CORE}/index.ts`]: "export * from './dates/index';",
      [`${CORE}/dates/index.ts`]: "export { addDays } from './days';",
      [`${CORE}/dates/days.ts`]: 'export function addDays(date: string) { return date; }',
      [APP]: app,
    };

    expect(namesakes(files)).toEqual([[`${APP}:1 addDays`, `${CORE}/dates/days.ts:1 addDays`]]);
  });

  it('leaves a name that the package keeps to itself', () => {
    const files = {
      [`${CORE}/index.ts`]: "export { other } from './days';",
      [`${CORE}/days.ts`]: 'export function addDays(date: string) { return date; }',
      [APP]: app,
    };

    expect(namesakes(files)).toEqual([]);
  });
});
