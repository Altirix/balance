/**
 * Pure Markdown scanning helpers. No I/O.
 */

export interface FencedBlock {
  /** 1-based line number of the opening fence. */
  startLine: number;
  /** 1-based line number of the closing fence (last line if the fence is never closed). */
  endLine: number;
  /** First word of the info string, lowercased (empty if none). */
  lang: string;
  /** Lines between the fences, joined with newlines. */
  code: string;
}

export interface MermaidBlock {
  /** 1-based position among the mermaid blocks of the file. */
  index: number;
  /** 1-based line number of the opening fence. */
  startLine: number;
  source: string;
}

interface ProseLine {
  /** 1-based line number in the source file. */
  line: number;
  text: string;
}

export interface ProseParagraph {
  /** Line of the first prose line in the paragraph. */
  startLine: number;
  lines: ProseLine[];
}

export interface ProseSentence {
  /** Line of the paragraph the sentence belongs to. */
  line: number;
  text: string;
}

const OPENING_FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const CLOSING_FENCE = /^ {0,3}(`{3,}|~{3,})\s*$/;

const HEADING = /^ {0,3}#{1,6}(\s|$)/;
const TABLE_ROW = /^\s*\|/;
const HTML_LINE = /^\s*</;
const LINK_REFERENCE_DEFINITION = /^\s*\[[^\]]+\]:\s/;
const LIST_MARKER = /^\s*(?:[-*+]|\d+[.)])\s+/;
const BLOCKQUOTE_MARKER = /^\s*(?:>\s?)+/;
const LINK_TOKEN = /!?\[[^\]]*\]\([^)]*\)/g;
const LINK_TEXT_ONLY = /!?\[([^\]]*)\]\([^)]*\)/g;
const BARE_URL = /https?:\/\/\S+/g;

function splitLines(markdown: string): string[] {
  return markdown.split(/\r?\n/);
}

/** Every fenced code block (``` or ~~~) in the document, in order. */
export function extractFencedBlocks(markdown: string): FencedBlock[] {
  const lines = splitLines(markdown);
  const blocks: FencedBlock[] = [];
  let open: { marker: string; startLine: number; lang: string; body: string[] } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? '';
    const lineNo = i + 1;

    if (open === null) {
      const m = OPENING_FENCE.exec(raw);
      if (!m) continue;
      const marker = m[1] ?? '';
      const info = (m[2] ?? '').trim();
      // A backtick fence's info string may not contain backticks; otherwise it is inline code.
      if (marker[0] === '`' && info.includes('`')) continue;
      open = {
        marker,
        startLine: lineNo,
        lang: (info.split(/\s+/)[0] ?? '').toLowerCase(),
        body: [],
      };
      continue;
    }

    const close = CLOSING_FENCE.exec(raw);
    if (close && close[1]?.[0] === open.marker[0] && (close[1]?.length ?? 0) >= open.marker.length) {
      blocks.push({
        startLine: open.startLine,
        endLine: lineNo,
        lang: open.lang,
        code: open.body.join('\n'),
      });
      open = null;
      continue;
    }
    open.body.push(raw);
  }

  if (open !== null) {
    // An unclosed fence runs to the end of the document (CommonMark behaviour).
    blocks.push({
      startLine: open.startLine,
      endLine: lines.length,
      lang: open.lang,
      code: open.body.join('\n'),
    });
  }
  return blocks;
}

/** The ```mermaid blocks of a document, numbered in order. */
export function extractMermaidBlocks(markdown: string): MermaidBlock[] {
  return extractFencedBlocks(markdown)
    .filter((block) => block.lang === 'mermaid')
    .map((block, i) => ({ index: i + 1, startLine: block.startLine, source: block.code }));
}

/** Line numbers inside fenced code blocks, fences included. */
function codeLines(markdown: string): Set<number> {
  const inCode = new Set<number>();
  for (const block of extractFencedBlocks(markdown)) {
    for (let n = block.startLine; n <= block.endLine; n++) inCode.add(n);
  }
  return inCode;
}

/** The last line of YAML front matter, or 0 when the document has none. */
function frontMatterEnd(lines: readonly string[]): number {
  if (lines[0]?.trim() !== '---') return 0;
  const closing = lines.findIndex((line, i) => i > 0 && line.trim() === '---');
  return closing > 0 ? closing + 1 : 0;
}

/** True for a line that is never prose: blank, a heading, a table row, HTML, a link definition. */
function isNonProseLine(raw: string): boolean {
  return (
    raw.trim() === '' ||
    HEADING.test(raw) ||
    TABLE_ROW.test(raw) ||
    HTML_LINE.test(raw) ||
    LINK_REFERENCE_DEFINITION.test(raw)
  );
}

/** Collects paragraphs; `end` closes the open one. */
class ParagraphCollector {
  readonly paragraphs: ProseParagraph[] = [];
  private current: ProseParagraph | undefined;

  end(): void {
    if (this.current) this.paragraphs.push(this.current);
    this.current = undefined;
  }

  add(line: number, text: string): void {
    this.current ??= { startLine: line, lines: [] };
    this.current.lines.push({ line, text });
  }
}

/**
 * Groups prose lines into paragraphs. Skipped (never part of a paragraph):
 * fenced code, YAML front matter, blank lines, headings, table rows, HTML,
 * link reference definitions and lines made only of links or bare URLs.
 * List items and blockquote markers are stripped, and each list item starts a new paragraph.
 */
export function extractProseParagraphs(markdown: string): ProseParagraph[] {
  const lines = splitLines(markdown);
  const inCode = codeLines(markdown);
  const skipUntil = frontMatterEnd(lines);
  const out = new ParagraphCollector();

  lines.forEach((raw, i) => {
    const lineNo = i + 1;
    if (lineNo <= skipUntil || inCode.has(lineNo) || isNonProseLine(raw)) {
      out.end();
      return;
    }
    let text = raw;
    if (LIST_MARKER.test(text)) {
      out.end();
      text = text.replace(LIST_MARKER, '');
    }
    text = text.replace(BLOCKQUOTE_MARKER, '');
    if (text.replace(LINK_TOKEN, '').replace(BARE_URL, '').trim() === '') out.end();
    else out.add(lineNo, text);
  });

  out.end();
  return out.paragraphs;
}

/**
 * Prose sentences, one per sentence, with each link replaced by its visible text.
 * A sentence is reported at the line where its paragraph starts.
 */
export function extractProseSentences(markdown: string): ProseSentence[] {
  const sentences: ProseSentence[] = [];
  for (const paragraph of extractProseParagraphs(markdown)) {
    const joined = paragraph.lines
      .map((l) => l.text.replace(LINK_TEXT_ONLY, '$1').trim())
      .join(' ')
      .trim();
    for (const sentence of joined.split(/(?<=[.!?])\s+/)) {
      const text = sentence.trim();
      if (text !== '') sentences.push({ line: paragraph.startLine, text });
    }
  }
  return sentences;
}
