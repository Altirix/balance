import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { firstErrorLine, runPool } from '../src/cli';
import { countWords, EM_DASH, lintDoc, type Issue, type LintSettings } from '../src/lint';

const root = resolve(import.meta.dirname, '../../..');
const settings = JSON.parse(
  readFileSync(resolve(root, 'tools/docs/docs-lint.config.json'), 'utf8'),
) as LintSettings;
const issuesOf = (kind: Issue['kind'], md: string, file = 'x.md'): Issue[] =>
  lintDoc(md, file, settings).filter((i) => i.kind === kind);

describe('countWords', () => {
  it('counts whitespace-separated words', () => {
    expect(countWords('one two  three\tfour')).toBe(4);
    expect(countWords('   ')).toBe(0);
  });
});

describe('findEmDashes', () => {
  it('flags an em dash in prose with its line number', () => {
    // The literal code point, so a wrong EM_DASH constant fails here.
    const md = ['First line.', 'Second \u2014 line.', 'Third line.'].join('\n');
    expect(issuesOf('em-dash', md)).toEqual([
      { kind: 'em-dash', line: 2, message: 'em dash (U+2014) in prose', fails: true },
    ]);
  });

  it('ignores em dashes inside fenced code blocks', () => {
    const md = ['```mermaid', `A ${EM_DASH} B`, '```', 'No dash here.'].join('\n');
    expect(issuesOf('em-dash', md)).toEqual([]);
  });

  it('ignores em dashes in headings, table rows and HTML', () => {
    const md = [`# Heading ${EM_DASH} x`, `| a ${EM_DASH} | b |`, `<span>${EM_DASH}</span>`].join('\n');
    expect(issuesOf('em-dash', md)).toEqual([]);
  });

  it('does not flag an en dash', () => {
    expect(issuesOf('em-dash', 'Pages 1–5 are here.')).toEqual([]);
  });
});

describe('findLongSentences', () => {
  const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(' ');

  it('warns on a sentence longer than the maximum', () => {
    const issues = issuesOf('long-sentence', `${words(21)}.`);
    expect(issues).toEqual([
      { kind: 'long-sentence', line: 1, message: 'sentence has 21 words (max 20)', fails: false },
    ]);
  });

  it('does not warn on a sentence exactly at the maximum', () => {
    expect(issuesOf('long-sentence', `${words(20)}.`)).toEqual([]);
  });

  it('counts words in sentences that wrap across lines in one paragraph', () => {
    const md = `${words(12)}\n${words(9)} end.`;
    const issues = issuesOf('long-sentence', md);
    expect(issues.map((i) => i.line)).toEqual([1]);
  });

  it('ignores long code blocks and table rows', () => {
    const md = ['```', `${words(40)}.`, '```', `| ${words(40)} |`].join('\n');
    expect(issuesOf('long-sentence', md)).toEqual([]);
  });
});

describe('lintDoc', () => {
  it('fails on an em dash and only warns on a long sentence', () => {
    const md = [`Short ${EM_DASH} sentence.`, Array.from({ length: 25 }, () => 'word').join(' ') + '.'].join(
      '\n\n',
    );
    const issues = lintDoc(md, 'x.md', settings);
    expect(issues.filter((i) => i.fails).map((i) => i.line)).toEqual([1]);
    expect(issues.filter((i) => !i.fails).map((i) => i.line)).toEqual([3]);
  });
});

const ids = (md: string): string[] =>
  issuesOf('banned-wording', md).map((i) => i.message.split(':')[0] ?? '');

describe('release wording: banned claims', () => {
  it('flags an end-to-end encryption claim, but not its honest denial', () => {
    expect(ids('Your data is end-to-end encrypted.')).toEqual(['e2e-encryption-claim']);
    expect(ids('There is no end-to-end encryption in v1.')).toEqual([]);
    expect(ids('| O4 | End-to-end encryption | Closed |')).toEqual([]);
    expect(ids('We do not encrypt group data end to end yet.')).toEqual([]);
  });

  it('flags anonymity, absolute security, compliance, and operator-blind claims', () => {
    expect(ids('Use is anonymous.')).toEqual(['anonymity-claim']);
    expect(ids('The server is 100% secure.')).toEqual(['absolute-security-claim']);
    expect(ids('Military-grade protection.')).toEqual(['absolute-security-claim']);
    expect(ids('Balance is GDPR compliant.')).toEqual(['compliance-claim']);
    expect(ids('We never see your data.')).toEqual(['operator-blind-claim']);
    expect(ids('The use is not anonymous.')).toEqual([]);
  });

  it('checks tables and headings, and skips fenced code', () => {
    expect(ids('| Promise | Fully secure |')).toEqual(['absolute-security-claim']);
    expect(ids('# Anonymous groups')).toEqual(['anonymity-claim']);
    expect(ids('```\nunhackable\n```')).toEqual([]);
  });

  it('reports the 1-based line', () => {
    const issues = issuesOf('banned-wording', 'fine\nunhackable');
    expect(issues).toMatchObject([{ kind: 'banned-wording', line: 2 }]);
  });
});

describe('release wording: required statements', () => {
  it('reports each statement that the privacy file lost', () => {
    const issues = issuesOf('missing-statement', 'We do not ask for your email.', 'claude/06-privacy.md');
    expect(issues.map((i) => i.message.split(':')[0]).sort()).toEqual([
      'statement-export-delete',
      'statement-no-ads',
      'statement-no-e2e',
      'statement-operator-reads',
    ]);
  });

  it('asks nothing of other files', () => {
    expect(issuesOf('missing-statement', 'x', 'claude/01-features.md')).toEqual([]);
  });
});

describe('release wording: the shipped docs', () => {
  it('has no banned wording and keeps the privacy statement', () => {
    const files = ['README.md', 'claude/00-decisions.md', 'claude/01-features.md', 'claude/02-architecture.md', 'claude/06-privacy.md'];
    for (const file of files) {
      const text = readFileSync(resolve(root, file), 'utf8');
      expect(
        lintDoc(text, file, settings).filter((i) => i.kind !== 'long-sentence'),
        file,
      ).toEqual([]);
    }
  });
});

describe('runPool', () => {
  it('keeps the input order and never runs more than the limit at once', async () => {
    let running = 0;
    let most = 0;
    const delays = [30, 5, 20, 1, 10, 15, 2];
    const out = await runPool(delays, 3, async (ms) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, ms));
      running -= 1;
      return ms * 2;
    });
    expect(out).toEqual(delays.map((ms) => ms * 2));
    expect(most).toBe(3);
  });

  it('returns an empty list for no items', async () => {
    expect(await runPool([], 4, () => Promise.resolve(1))).toEqual([]);
  });
});

describe('firstErrorLine', () => {
  it('picks the first line that names an error, else the first line, else a fixed text', () => {
    expect(firstErrorLine('\n  loading\nParse error on line 2\nError: second\n')).toBe(
      'Parse error on line 2',
    );
    expect(firstErrorLine('\n  first\nsecond')).toBe('first');
    expect(firstErrorLine(' \n ')).toBe('mmdc exited with a non-zero status');
  });
});
