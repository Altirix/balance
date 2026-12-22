import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../src/config';
import {
  contractProblem,
  newestNotes,
  readableWords,
  readNotes,
  readReleased,
  wordsOf,
} from '../src/wire-contract';

it('the release notes warn when apps on the last release cannot read what this one writes', async () => {
  const now = await readableWords(join(REPO_ROOT, 'packages/schema/src'));

  expect(contractProblem(readReleased(), now, readNotes())).toBeNull();
});

describe('contractProblem', () => {
  const before = {
    released: '0.7.2',
    words: ['.events[]<expense.created>.type = expense.created'],
  };
  const comment = '.events[]<comment.added>.type = comment.added';
  const now = [...before.words, comment];

  it('names what is new when the next notes say nothing', () => {
    const problem = contractProblem(before, now, { version: '0.8.0', text: 'Comments!' });

    expect(problem).toContain(comment);
  });

  it.each([
    ['the notes warn', now, { version: '0.8.0', text: 'Update every device in a group.' }],
    ['the next notes are not written yet', now, { version: '0.7.2', text: '' }],
    ['something is only removed', [], { version: '0.8.0', text: '' }],
  ])('is fine when %s', (_when, words, notes) => {
    expect(contractProblem(before, words, notes)).toBeNull();
  });
});

it('wordsOf lists the fields and choices of a schema, under the event they belong to', () => {
  const event = {
    properties: {
      type: { const: 'bill.added' },
      payload: { properties: { every: { enum: ['week', 'day'] } } },
    },
  };

  expect(wordsOf({ properties: { events: { items: { oneOf: [event] } } } })).toEqual([
    '.events',
    '.events[]<bill.added>.type',
    '.events[]<bill.added>.type = bill.added',
    '.events[]<bill.added>.payload',
    '.events[]<bill.added>.payload.every',
    '.events[]<bill.added>.payload.every = week',
    '.events[]<bill.added>.payload.every = day',
  ]);
});

it('newestNotes orders versions by number', () => {
  expect(newestNotes(['0.9.0.md', '0.10.md', '0.2.md', 'TEMPLATE.md'])).toBe('0.10');
});
