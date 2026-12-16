import { describe, expect, it } from 'vitest';
import {
  extractFencedBlocks,
  extractMermaidBlocks,
  extractProseParagraphs,
  extractProseSentences,
} from '../src/lint';

describe('extractFencedBlocks', () => {
  it('returns each fenced block with its language, lines and code', () => {
    const md = ['# Title', '', '```mermaid', 'flowchart LR', '  A --> B', '```', '', '```ts', 'const x = 1;', '```'].join(
      '\n',
    );
    const blocks = extractFencedBlocks(md);
    expect(blocks).toEqual([
      { startLine: 3, endLine: 6, lang: 'mermaid', code: 'flowchart LR\n  A --> B' },
      { startLine: 8, endLine: 10, lang: 'ts', code: 'const x = 1;' },
    ]);
  });

  it('accepts tilde fences and closing fences at least as long as the opening', () => {
    const md = ['~~~mermaid', 'pie', '~~~', '', '````md', '```', 'inner', '```', '````'].join('\n');
    const blocks = extractFencedBlocks(md);
    expect(blocks.map((b) => [b.lang, b.startLine, b.endLine])).toEqual([
      ['mermaid', 1, 3],
      ['md', 5, 9],
    ]);
    expect(blocks[1]?.code).toBe('```\ninner\n```');
  });

  it('treats an unclosed fence as running to the end of the document', () => {
    const blocks = extractFencedBlocks('intro\n```mermaid\nflowchart LR\nA --> B');
    expect(blocks).toEqual([{ startLine: 2, endLine: 4, lang: 'mermaid', code: 'flowchart LR\nA --> B' }]);
  });

  it('does not treat inline triple-backtick code with backticks in the info string as a fence', () => {
    expect(extractFencedBlocks('```foo``` here\nprose')).toEqual([]);
  });
});

describe('extractMermaidBlocks', () => {
  it('returns only mermaid blocks, numbered in order', () => {
    const md = [
      '```js',
      'let a;',
      '```',
      '```mermaid',
      'graph TD',
      '```',
      '```MERMAID',
      'pie',
      '```',
    ].join('\n');
    expect(extractMermaidBlocks(md)).toEqual([
      { index: 1, startLine: 4, source: 'graph TD' },
      { index: 2, startLine: 7, source: 'pie' },
    ]);
  });
});

describe('extractProseParagraphs', () => {
  const texts = (md: string) =>
    extractProseParagraphs(md).map((p) => p.lines.map((l) => l.text));

  it('skips fenced code, headings, table rows, HTML, blank lines and link reference definitions', () => {
    const md = [
      '# Heading line',
      'First prose line.',
      '',
      '```',
      'code line',
      '```',
      '| a | b |',
      '|---|---|',
      '<div>html</div>',
      '[ref]: https://example.com',
      'Second prose line.',
    ].join('\n');
    expect(texts(md)).toEqual([['First prose line.'], ['Second prose line.']]);
  });

  it('skips link-only and bare-URL lines but keeps lines with other words', () => {
    const md = [
      '[Docs](claude/01-features.md)',
      'https://example.com/path',
      '- [Architecture](claude/02-architecture.md)',
      'See [Architecture](claude/02-architecture.md) for details.',
    ].join('\n');
    expect(texts(md)).toEqual([['See [Architecture](claude/02-architecture.md) for details.']]);
  });

  it('starts a new paragraph for each list item and strips the marker', () => {
    const md = ['- first item text', 'continued here', '- second item', '1. third item'].join('\n');
    expect(texts(md)).toEqual([['first item text', 'continued here'], ['second item'], ['third item']]);
  });

  it('skips YAML front matter', () => {
    const md = ['---', 'title: Not prose.', '---', 'Real prose.'].join('\n');
    expect(texts(md)).toEqual([['Real prose.']]);
  });
});

describe('extractProseSentences', () => {
  it('splits paragraphs into sentences and replaces links with their text', () => {
    const md = 'See [the guide](docs/guide.md). It is short! Is it long? Yes.\nSecond line here.';
    expect(extractProseSentences(md)).toEqual([
      { line: 1, text: 'See the guide.' },
      { line: 1, text: 'It is short!' },
      { line: 1, text: 'Is it long?' },
      { line: 1, text: 'Yes.' },
      { line: 1, text: 'Second line here.' },
    ]);
  });

  it('reports a sentence at the line where its paragraph starts', () => {
    const md = '# Title\n\nFirst para.\n\n- item one\n- item two';
    expect(extractProseSentences(md).map((s) => [s.line, s.text])).toEqual([
      [3, 'First para.'],
      [5, 'item one'],
      [6, 'item two'],
    ]);
  });
});
