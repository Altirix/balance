import { rawTexts } from '@balance/tools-ci/screen-text';
import { afterEach, describe, expect, it } from 'vitest';

// test/setup.ts runs `rawTexts` after every web test; these show what it does and does not find.
afterEach(() => document.body.replaceChildren());

describe('rawTexts', () => {
  it.each([
    'Made on 2026-12-22',
    'Spending in 2026-12',
    'NaN left',
    'Paid by undefined',
    '[object Object]',
    'Invalid Date',
    'Hello {name}',
  ])('finds "%s"', (text) => {
    document.body.innerHTML = '<p></p>';
    document.querySelector('p')?.append(text);

    expect(rawTexts()).toEqual([text]);
  });

  it('finds a broken value in a label that is only read aloud', () => {
    document.body.innerHTML = '<button aria-label="Remove undefined">x</button>';

    expect(rawTexts()).toEqual(['Remove undefined']);
  });

  it('accepts dates as people write them, amounts, and lines quoted from a file', () => {
    document.body.innerHTML =
      '<p>22 Dec 2026</p><p>£2,026.12</p><p>Undefined Coffee</p><code>2026-12-22,Tea</code>';

    expect(rawTexts()).toEqual([]);
  });
});
