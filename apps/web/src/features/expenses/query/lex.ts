/**
 * Lexer of the expense search (project file balance-design/build/search-syntax.md). Splits what
 * was typed into words, quoted phrases, brackets and the logic words AND, OR and NOT, and keeps
 * where each one stands, so a chip's × can take its words out of the field again.
 */

export type LexKind = 'word' | 'phrase' | 'open' | 'close' | 'and' | 'or' | 'not';

export interface Lexeme {
  kind: LexKind;
  /** The word as typed; for a phrase, the text inside the quotes. */
  text: string;
  /** `-` before the word or phrase: exclude it. */
  minus: boolean;
  /** Where it stands in the query: `start` included, `end` excluded. */
  start: number;
  end: number;
}

const QUOTES = /[“”„]/g;

/** End of the quoted text that opens at `at`: after the closing quote, or the end of the query. */
function quoteEnd(text: string, at: number): number {
  const close = text.indexOf('"', at + 1);
  return close < 0 ? text.length : close + 1;
}

/** End of a word from `at`: a space or a bracket. A quote inside it (in:"eating out") runs to its close. */
function wordEnd(text: string, at: number): number {
  let end = at;
  while (end < text.length && !/[\s()]/.test(text[end] as string)) {
    end = text[end] === '"' ? quoteEnd(text, end) : end + 1;
  }
  return end;
}

const LOGIC: Readonly<Record<string, LexKind>> = { AND: 'and', OR: 'or', NOT: 'not' };

/** A `-` that stands right before a word or phrase. */
function minusAt(text: string, at: number): boolean {
  return text[at] === '-' && at + 1 < text.length && !/[\s)]/.test(text[at + 1] as string);
}

/** The word or phrase from `start`. */
function termAt(text: string, start: number): Lexeme {
  const minus = minusAt(text, start);
  const at = minus ? start + 1 : start;
  if (text[at] === '"') {
    const end = quoteEnd(text, at);
    const inner = text.slice(at + 1, text[end - 1] === '"' && end - 1 > at ? end - 1 : end);
    return { kind: 'phrase', text: inner.trim().replace(/\s+/g, ' '), minus, start, end };
  }
  const end = wordEnd(text, at);
  const word = text.slice(at, end);
  const kind = (!minus && LOGIC[word]) || 'word';
  return { kind, text: word, minus, start, end };
}

/** Splits on spaces. A quoted phrase stays one lexeme; `(` and `)` stand on their own. */
export function lex(query: string): Lexeme[] {
  const text = query.replace(QUOTES, '"');
  const out: Lexeme[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i] as string;
    if (/\s/.test(ch)) {
      i += 1;
    } else if (ch === '(' || ch === ')') {
      out.push({
        kind: ch === '(' ? 'open' : 'close',
        text: ch,
        minus: false,
        start: i,
        end: i + 1,
      });
      i += 1;
    } else {
      const lexeme = termAt(text, i);
      out.push(lexeme);
      i = lexeme.end;
    }
  }
  return out;
}
