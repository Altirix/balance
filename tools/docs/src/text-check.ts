/**
 * Pure prose checks: em dashes (error) and over-long sentences (warning).
 */
import { extractProseParagraphs, extractProseSentences } from './extract';

export const EM_DASH = String.fromCharCode(0x2014);

export interface TextIssue {
  kind: 'em-dash' | 'long-sentence';
  /** 1-based line number in the source file. */
  line: number;
  message: string;
}

export interface TextCheckResult {
  /** Em dash occurrences. These fail the lint. */
  errors: TextIssue[];
  /** Over-long sentences. These only warn. */
  warnings: TextIssue[];
}

/** Number of whitespace-separated words. */
export function countWords(text: string): number {
  return text.split(/\s+/).filter((word) => word !== '').length;
}

/** One issue per prose line that contains an em dash. */
export function findEmDashes(markdown: string): TextIssue[] {
  const issues: TextIssue[] = [];
  for (const paragraph of extractProseParagraphs(markdown)) {
    for (const { line, text } of paragraph.lines) {
      if (text.includes(EM_DASH)) {
        issues.push({ kind: 'em-dash', line, message: 'em dash (U+2014) in prose' });
      }
    }
  }
  return issues;
}

/** One issue per prose sentence longer than maxWords. */
export function findLongSentences(markdown: string, maxWords: number): TextIssue[] {
  const issues: TextIssue[] = [];
  for (const sentence of extractProseSentences(markdown)) {
    const words = countWords(sentence.text);
    if (words > maxWords) {
      issues.push({
        kind: 'long-sentence',
        line: sentence.line,
        message: `sentence has ${words} words (max ${maxWords})`,
      });
    }
  }
  return issues;
}

export function checkText(markdown: string, maxWords: number): TextCheckResult {
  return {
    errors: findEmDashes(markdown),
    warnings: findLongSentences(markdown, maxWords),
  };
}
