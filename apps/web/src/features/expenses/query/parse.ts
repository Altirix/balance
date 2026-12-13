import { foldText } from '../search/parse';
import { lex, type Lexeme } from './lex';
import type { ParsedQuery, QueryContext, QueryHint, QueryNode } from './model';
import { readWord } from './read';

/**
 * Parser of the expense search (project file balance-design/build/search-syntax.md). Terms next
 * to each other must all match (AND). `OR` binds tighter than AND, `NOT` and `-` exclude, and
 * brackets group. Mistakes are never guessed at: an extra `OR` or `)` is left out and a missing
 * `)` is added, each with a hint.
 */
class Parser {
  private at = 0;
  private depth = 0;
  readonly hints: QueryHint[] = [];

  constructor(
    private readonly lexemes: readonly Lexeme[],
    private readonly ctx: QueryContext,
  ) {}

  private peek(): Lexeme | undefined {
    return this.lexemes[this.at];
  }

  private hint(hint: QueryHint): void {
    if (
      !this.hints.some((h) => h.kind === hint.kind && JSON.stringify(h) === JSON.stringify(hint))
    ) {
      this.hints.push(hint);
    }
  }

  /** Terms up to the end, or up to the `)` that closes the current bracket. */
  sequence(): QueryNode[] {
    const out: QueryNode[] = [];
    for (let next = this.peek(); next !== undefined; next = this.peek()) {
      if (next.kind === 'close') {
        if (this.depth > 0) break;
        this.hint({ kind: 'extra-bracket' });
        this.at += 1;
      } else if (next.kind === 'and') {
        this.at += 1;
      } else if (next.kind === 'or') {
        this.hint({ kind: 'extra-or' });
        this.at += 1;
      } else {
        const node = this.either();
        if (node !== null) out.push(node);
      }
    }
    return out;
  }

  /** `a OR b OR c`. An `OR` with nothing on one side is left out. */
  private either(): QueryNode | null {
    const first = this.unary();
    const children = first === null ? [] : [first];
    while (this.peek()?.kind === 'or') {
      this.at += 1;
      const next = this.peek();
      if (
        next === undefined ||
        next.kind === 'or' ||
        next.kind === 'and' ||
        next.kind === 'close'
      ) {
        this.hint({ kind: 'extra-or' });
        continue;
      }
      const node = this.unary();
      if (node !== null) children.push(node);
    }
    if (children.length <= 1) return children[0] ?? null;
    return { kind: 'or', children, start: spanStart(children), end: spanEnd(children) };
  }

  private unary(): QueryNode | null {
    const lexeme = this.peek();
    if (lexeme === undefined) return null;
    if (lexeme.kind === 'not') {
      this.at += 1;
      const child = this.unary();
      return child === null ? null : { kind: 'not', child, start: lexeme.start, end: child.end };
    }
    if (lexeme.kind === 'open') return this.group(lexeme);
    this.at += 1;
    const node = this.atom(lexeme);
    if (node === null || !lexeme.minus) return node;
    return { kind: 'not', child: node, start: lexeme.start, end: lexeme.end };
  }

  private group(open: Lexeme): QueryNode | null {
    this.at += 1;
    this.depth += 1;
    const children = this.sequence();
    this.depth -= 1;
    const close = this.peek();
    let end: number;
    if (close?.kind === 'close') {
      this.at += 1;
      end = close.end;
    } else {
      this.hint({ kind: 'closed-bracket' });
      end = children.length === 0 ? open.end : spanEnd(children);
    }
    if (children.length === 0) return null;
    if (children.length === 1) {
      const only = children[0] as QueryNode;
      return { ...only, start: open.start, end };
    }
    return { kind: 'and', children, start: open.start, end };
  }

  private atom(lexeme: Lexeme): QueryNode | null {
    const { start, end } = lexeme;
    if (lexeme.kind === 'phrase') {
      const text = foldText(lexeme.text);
      return text === '' ? null : { kind: 'text', text, start, end };
    }
    const reading = readWord(lexeme.text, this.ctx);
    switch (reading.kind) {
      case 'empty':
        return null;
      case 'filter':
        return { kind: 'filter', filter: reading.filter, raw: lexeme.text, start, end };
      case 'unknown-key':
        this.hint({ kind: 'unknown-key', key: reading.key });
        return { kind: 'text', text: foldText(lexeme.text), start, end };
      default:
        return { kind: 'text', text: foldText(lexeme.text), start, end };
    }
  }
}

function spanStart(nodes: readonly QueryNode[]): number {
  return Math.min(...nodes.map((n) => n.start));
}

function spanEnd(nodes: readonly QueryNode[]): number {
  return Math.max(...nodes.map((n) => n.end));
}

/** Reads what was typed into terms that must all match, and hints about what was left out. */
export function parseSearch(query: string, ctx: QueryContext): ParsedQuery {
  const parser = new Parser(lex(query), ctx);
  const terms = parser.sequence();
  return { terms, hints: parser.hints };
}
