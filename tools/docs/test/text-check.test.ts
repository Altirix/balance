import { describe, expect, it } from 'vitest';
import { checkText, countWords, EM_DASH, findEmDashes, findLongSentences } from '../src/text-check';

describe('countWords', () => {
  it('counts whitespace-separated words', () => {
    expect(countWords('one two  three\tfour')).toBe(4);
    expect(countWords('   ')).toBe(0);
  });
});

describe('findEmDashes', () => {
  it('uses the real em dash code point', () => {
    expect(EM_DASH).toBe('\u2014');
  });

  it('flags an em dash in prose with its line number', () => {
    const md = ['First line.', `Second ${EM_DASH} line.`, 'Third line.'].join('\n');
    expect(findEmDashes(md)).toEqual([
      { kind: 'em-dash', line: 2, message: 'em dash (U+2014) in prose' },
    ]);
  });

  it('ignores em dashes inside fenced code blocks', () => {
    const md = ['```mermaid', `A ${EM_DASH} B`, '```', 'No dash here.'].join('\n');
    expect(findEmDashes(md)).toEqual([]);
  });

  it('ignores em dashes in headings, table rows and HTML', () => {
    const md = [`# Heading ${EM_DASH} x`, `| a ${EM_DASH} | b |`, `<span>${EM_DASH}</span>`].join('\n');
    expect(findEmDashes(md)).toEqual([]);
  });

  it('does not flag an en dash', () => {
    expect(findEmDashes('Pages 1–5 are here.')).toEqual([]);
  });
});

describe('findLongSentences', () => {
  const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(' ');

  it('warns on a sentence longer than the maximum', () => {
    const issues = findLongSentences(`${words(21)}.`, 20);
    expect(issues).toEqual([
      { kind: 'long-sentence', line: 1, message: 'sentence has 21 words (max 20)' },
    ]);
  });

  it('does not warn on a sentence exactly at the maximum', () => {
    expect(findLongSentences(`${words(20)}.`, 20)).toEqual([]);
  });

  it('counts words in sentences that wrap across lines in one paragraph', () => {
    const md = `${words(12)}\n${words(9)} end.`;
    const issues = findLongSentences(md, 20);
    expect(issues.map((i) => i.line)).toEqual([1]);
  });

  it('ignores long code blocks and table rows', () => {
    const md = ['```', `${words(40)}.`, '```', `| ${words(40)} |`].join('\n');
    expect(findLongSentences(md, 20)).toEqual([]);
  });
});

describe('checkText', () => {
  it('separates em dash errors from long-sentence warnings', () => {
    const md = [`Short ${EM_DASH} sentence.`, Array.from({ length: 25 }, () => 'word').join(' ') + '.'].join(
      '\n\n',
    );
    const result = checkText(md, 20);
    expect(result.errors.map((i) => i.line)).toEqual([1]);
    expect(result.warnings.map((i) => i.line)).toEqual([3]);
  });
});
