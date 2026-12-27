import { SYNTAX, readFilter, specOf, type Filter, type QueryContext } from './keys';
import { foldText } from '@balance/core';

/**
 * Parser of the expense search (project file balance-design/build/search-syntax.md). Terms next
 * to each other must all match (AND). `OR` binds tighter than AND, `NOT` and `-` exclude, and
 * brackets group. A word is an operator only when it is written as one (`key:value`, `@name`,
 * `>50`); anything else is text. Mistakes are never guessed at: an extra `OR` or `)` is left out
 * and a missing `)` is added, each with a hint.
 */

type LexKind = 'word' | 'phrase' | 'open' | 'close' | 'and' | 'or' | 'not';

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

/** The parsed query. `start` and `end` are where the node's words stand in the query. */
export type QueryNode =
  /** `exact`: in quotes, so a receipt's shorthand of it does not count. */
  | { kind: 'text'; text: string; exact: boolean; start: number; end: number }
  | { kind: 'filter'; filter: Filter; raw: string; start: number; end: number }
  | { kind: 'not'; child: QueryNode; start: number; end: number }
  | { kind: 'or'; children: QueryNode[]; start: number; end: number }
  | { kind: 'and'; children: QueryNode[]; start: number; end: number };

/** A note under the field about something the search read in its own way. */
export type QueryHint =
  { kind: 'unknownKey'; key: string } | { kind: 'closedBracket' | 'extraBracket' | 'extraOr' };

export interface ParsedQuery {
  /** The top-level terms, all of which must match. */
  terms: QueryNode[];
  hints: QueryHint[];
}

/** A bracket, a quoted phrase, or a word, which may hold a quoted value (`in:"eating out"`). */
const LEXEME = /[()]|-?"[^"]*"?|(?:[^\s()"]|"[^"]*"?)+/g;
const LOGIC: Readonly<Record<string, LexKind>> = { AND: 'and', OR: 'or', NOT: 'not' };

/** Splits on spaces. A quoted phrase stays one lexeme; `(` and `)` stand on their own. */
export function lex(query: string): Lexeme[] {
  return [...query.replace(/[“”„]/g, '"').matchAll(LEXEME)].map((match) => {
    const text = match[0];
    const start = match.index;
    const end = start + text.length;
    if (text === '(' || text === ')') {
      return { kind: text === '(' ? 'open' : 'close', text, minus: false, start, end };
    }
    const minus = text.length > 1 && text.startsWith('-');
    const body = minus ? text.slice(1) : text;
    if (body.startsWith('"')) {
      const inner = body.slice(1, body.length > 1 && body.endsWith('"') ? -1 : undefined);
      return { kind: 'phrase', text: inner.trim().replace(/\s+/g, ' '), minus, start, end };
    }
    return { kind: (!minus && LOGIC[body]) || 'word', text: body, minus, start, end };
  });
}

/** What one word is: text, a filter, nothing yet (an operator still being typed), or an unknown key. */
type WordReading =
  | { kind: 'text' }
  | { kind: 'filter'; filter: Filter }
  | { kind: 'empty' }
  | { kind: 'unknown-key'; key: string };

/** Reads one unquoted word. */
export function readWord(word: string, ctx: QueryContext): WordReading {
  const syntax = SYNTAX.find((s) => word.toLowerCase().startsWith(s.text));
  if (syntax === undefined) {
    // A word such as `foo:bar` names an unknown key; a time such as 10:30 is text.
    const key = /^(\p{L}+):/u.exec(word)?.[1];
    return key === undefined ? { kind: 'text' } : { kind: 'unknown-key', key };
  }
  const value = word.slice(syntax.text.length).replace(/"/g, '').trim().replace(/\s+/g, ' ');
  if (value === '') return { kind: 'empty' };
  const filter: Filter = readFilter(syntax.key, value, ctx, syntax.text) ?? {
    key: 'error',
    problem: specOf(syntax.key).problem,
    value,
    op: syntax.text,
  };
  return { kind: 'filter', filter };
}

const spanOf = (nodes: readonly QueryNode[]) => ({
  start: Math.min(...nodes.map((n) => n.start)),
  end: Math.max(...nodes.map((n) => n.end)),
});

/** Reads what was typed into terms that must all match, and hints about what was left out. */
export function parseSearch(query: string, ctx: QueryContext): ParsedQuery {
  const lexemes = lex(query);
  const hints: QueryHint[] = [];
  let at = 0;
  let depth = 0;
  const peek = () => lexemes[at];
  const hint = (h: QueryHint) => {
    if (!hints.some((old) => JSON.stringify(old) === JSON.stringify(h))) hints.push(h);
  };

  /** Terms up to the end, or up to the `)` that closes the current bracket. */
  function sequence(): QueryNode[] {
    const out: QueryNode[] = [];
    for (let next = peek(); next !== undefined; next = peek()) {
      if (next.kind === 'close' && depth > 0) break;
      if (next.kind === 'close') hint({ kind: 'extraBracket' });
      if (next.kind === 'or') hint({ kind: 'extraOr' });
      if (next.kind === 'close' || next.kind === 'or' || next.kind === 'and') at += 1;
      else {
        const node = either();
        if (node !== null) out.push(node);
      }
    }
    return out;
  }

  /** `a OR b OR c`. An `OR` with nothing on one side is left out. */
  function either(): QueryNode | null {
    const children = [unary()].filter((n) => n !== null);
    while (peek()?.kind === 'or') {
      at += 1;
      const next = peek()?.kind;
      if (next === undefined || next === 'or' || next === 'and' || next === 'close') {
        hint({ kind: 'extraOr' });
        continue;
      }
      const node = unary();
      if (node !== null) children.push(node);
    }
    if (children.length <= 1) return children[0] ?? null;
    return { kind: 'or', children, ...spanOf(children) };
  }

  function unary(): QueryNode | null {
    const lexeme = peek();
    if (lexeme === undefined) return null;
    if (lexeme.kind === 'open') return group(lexeme);
    at += 1;
    if (lexeme.kind === 'not') {
      const child = unary();
      return child && { kind: 'not', child, start: lexeme.start, end: child.end };
    }
    const node = atom(lexeme);
    if (node === null || !lexeme.minus) return node;
    return { kind: 'not', child: node, start: lexeme.start, end: lexeme.end };
  }

  function group(open: Lexeme): QueryNode | null {
    at += 1;
    depth += 1;
    const children = sequence();
    depth -= 1;
    const close = peek();
    if (close === undefined) hint({ kind: 'closedBracket' });
    else at += 1;
    const end = close?.end ?? (children.length === 0 ? open.end : spanOf(children).end);
    if (children.length === 0) return null;
    const only = children.length === 1 ? children[0] : undefined;
    return only
      ? { ...only, start: open.start, end }
      : { kind: 'and', children, start: open.start, end };
  }

  function atom(lexeme: Lexeme): QueryNode | null {
    const { start, end } = lexeme;
    const reading: WordReading =
      lexeme.kind === 'phrase' ? { kind: 'text' } : readWord(lexeme.text, ctx);
    if (reading.kind === 'empty') return null;
    if (reading.kind === 'filter') return { ...reading, raw: lexeme.text, start, end };
    if (reading.kind === 'unknown-key') hint({ kind: 'unknownKey', key: reading.key });
    const text = foldText(lexeme.text);
    return text === '' ? null : { kind: 'text', text, exact: lexeme.kind === 'phrase', start, end };
  }

  return { terms: sequence(), hints };
}
