/**
 * Docs lint rules: the Markdown model (fences, prose paragraphs, sentences) and the table of
 * checks that run over it. Pure, no I/O. Usage and exit codes: see cli.ts.
 */

export const EM_DASH = String.fromCharCode(0x2014);

export interface FencedBlock {
  startLine: number;
  /** The closing fence, or the last line when the fence is never closed (as in CommonMark). */
  endLine: number;
  /** First word of the info string, lowercased. */
  lang: string;
  code: string;
}

interface ProseLine {
  line: number;
  text: string;
}

const OPENING_FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const CLOSING_FENCE = /^ {0,3}(`{3,}|~{3,})\s*$/;
/** Lines that are never prose: blank, heading, table row, HTML, link reference definition. */
const NOT_PROSE = [/^\s*$/, /^ {0,3}#{1,6}(\s|$)/, /^\s*\|/, /^\s*</, /^\s*\[[^\]]+\]:\s/];
const LIST_MARKER = /^\s*(?:[-*+]|\d+[.)])\s+/;
const BLOCKQUOTE_MARKER = /^\s*(?:>\s?)+/;
const LINK = /!?\[([^\]]*)\]\([^)]*\)/g;
const BARE_URL = /https?:\/\/\S+/g;

export function extractFencedBlocks(markdown: string): FencedBlock[] {
  const lines = markdown.split(/\r?\n/);
  const blocks: FencedBlock[] = [];
  let open: { marker: string; startLine: number; lang: string; body: string[] } | null = null;
  const close = (endLine: number) => {
    if (open === null) return;
    const { startLine, lang, body } = open;
    blocks.push({ startLine, endLine, lang, code: body.join('\n') });
    open = null;
  };
  for (const [i, raw] of lines.entries()) {
    if (open === null) {
      const [, marker = '', rest = ''] = OPENING_FENCE.exec(raw) ?? [];
      const info = rest.trim();
      // A backtick fence's info string may not hold backticks; such a line is inline code.
      if (marker === '' || (marker.startsWith('`') && info.includes('`'))) continue;
      open = { marker, startLine: i + 1, lang: (info.split(/\s+/)[0] ?? '').toLowerCase(), body: [] };
      continue;
    }
    const fence = CLOSING_FENCE.exec(raw)?.[1] ?? '';
    if (fence[0] === open.marker[0] && fence.length >= open.marker.length) close(i + 1);
    else open.body.push(raw);
  }
  close(lines.length);
  return blocks;
}

export function extractMermaidBlocks(markdown: string) {
  return extractFencedBlocks(markdown)
    .filter((block) => block.lang === 'mermaid')
    .map((block, i) => ({ index: i + 1, startLine: block.startLine, source: block.code }));
}

/**
 * Prose lines grouped into paragraphs. Fenced code, YAML front matter, NOT_PROSE lines and lines
 * made only of links or bare URLs end a paragraph. List and blockquote markers are stripped, and
 * each list item starts a new paragraph.
 */
export function extractProseParagraphs(markdown: string): { startLine: number; lines: ProseLine[] }[] {
  const lines = markdown.split(/\r?\n/);
  const skip = new Set<number>();
  for (const block of extractFencedBlocks(markdown)) {
    for (let n = block.startLine; n <= block.endLine; n++) skip.add(n);
  }
  const frontMatterEnd = lines[0]?.trim() === '---' ? lines.findIndex((l, i) => i > 0 && l.trim() === '---') + 1 : 0;
  const paragraphs: ProseLine[][] = [];
  let current: ProseLine[] = [];
  const end = () => {
    if (current.length > 0) paragraphs.push(current);
    current = [];
  };
  lines.forEach((raw, i) => {
    const line = i + 1;
    if (line <= frontMatterEnd || skip.has(line) || NOT_PROSE.some((re) => re.test(raw))) return end();
    if (LIST_MARKER.test(raw)) end();
    const text = raw.replace(LIST_MARKER, '').replace(BLOCKQUOTE_MARKER, '');
    if (text.replace(LINK, '').replace(BARE_URL, '').trim() === '') end();
    else current.push({ line, text });
  });
  end();
  return paragraphs.map((p) => ({ startLine: p[0]?.line ?? 0, lines: p }));
}

/** Sentences of the prose, links replaced by their text, each at its paragraph's first line. */
export function extractProseSentences(markdown: string): ProseLine[] {
  return extractProseParagraphs(markdown).flatMap((paragraph) =>
    paragraph.lines
      .map((l) => l.text.replace(LINK, '$1').trim())
      .join(' ')
      .split(/(?<=[.!?])\s+/)
      .map((text) => ({ line: paragraph.startLine, text: text.trim() }))
      .filter((s) => s.text !== ''),
  );
}

export function countWords(text: string): number {
  return text.split(/\s+/).filter((word) => word !== '').length;
}

/** A claim the product cannot back up. A line that also matches `unless` is an honest limit. */
export interface BannedRule {
  id: string;
  pattern: string;
  unless?: string;
  reason: string;
}

/** A statement that `file` (relative to the repository root) must keep. */
export interface RequiredRule {
  id: string;
  file: string;
  pattern: string;
  reason: string;
}

export interface LintSettings {
  maxSentenceWords: number;
  releaseWording: { banned: BannedRule[]; required: RequiredRule[] };
}

export interface Issue {
  kind: CheckKind;
  /** 1-based, or 0 for a statement the file lacks. */
  line: number;
  message: string;
  /** False for a warning, which never fails the run. */
  fails: boolean;
}

interface Check {
  fails: boolean;
  find: (markdown: string, file: string, settings: LintSettings) => Omit<Issue, 'kind' | 'fails'>[];
}

/** Every docs check. Patterns of the wording rules are case-insensitive. */
const CHECKS = {
  'em-dash': {
    fails: true,
    find: (markdown) =>
      extractProseParagraphs(markdown)
        .flatMap((p) => p.lines)
        .filter((l) => l.text.includes(EM_DASH))
        .map(({ line }) => ({ line, message: 'em dash (U+2014) in prose' })),
  },
  'long-sentence': {
    fails: false,
    find: (markdown, _file, { maxSentenceWords: max }) =>
      extractProseSentences(markdown)
        .map((s) => ({ line: s.line, words: countWords(s.text) }))
        .filter((s) => s.words > max)
        .map(({ line, words }) => ({ line, message: `sentence has ${words} words (max ${max})` })),
  },
  // Tables and headings are read too: the promises sit there. Fenced code is not.
  'banned-wording': {
    fails: true,
    find: (markdown, _file, { releaseWording }) => {
      const code = new Set(extractFencedBlocks(markdown).flatMap((b) => range(b.startLine, b.endLine)));
      return markdown.split(/\r?\n/).flatMap((text, i) =>
        code.has(i + 1)
          ? []
          : releaseWording.banned
              .filter((r) => new RegExp(r.pattern, 'i').test(text))
              .filter((r) => r.unless === undefined || !new RegExp(r.unless, 'i').test(text))
              .map((r) => ({ line: i + 1, message: `${r.id}: ${r.reason}` })),
      );
    },
  },
  'missing-statement': {
    fails: true,
    find: (markdown, file, { releaseWording }) =>
      releaseWording.required
        .filter((r) => r.file === file && !new RegExp(r.pattern, 'i').test(markdown))
        .map((r) => ({ line: 0, message: `${r.id}: ${r.reason}` })),
  },
} as const satisfies Record<string, Check>;

type CheckKind = keyof typeof CHECKS;

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

/** Runs every check over one document. `file` is relative to the repository root. */
export function lintDoc(markdown: string, file: string, settings: LintSettings): Issue[] {
  return Object.entries(CHECKS).flatMap(([kind, check]: [string, Check]) =>
    check.find(markdown, file, settings).map((issue) => ({ ...issue, kind: kind as CheckKind, fails: check.fails })),
  );
}
