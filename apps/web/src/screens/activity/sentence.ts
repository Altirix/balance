/** A piece of an Activity sentence; `strong` pieces are the names the row sets in bold. */
export interface SentencePart {
  text: string;
  strong: boolean;
  /** True for the subject: the row links it to the expense (gap 89). */
  subject?: boolean;
}

/**
 * Splits "Ines edited Pastéis de nata" into the author, the plain words and the subject, so the
 * row can set the two names in bold (board Activity). A name that is not in the sentence stays
 * plain: the sentence is always shown whole.
 */
export function sentenceParts(
  sentence: string,
  author: string,
  subject: string | null,
): SentencePart[] {
  const parts: SentencePart[] = [];
  let rest = sentence;
  if (author !== '' && rest.startsWith(author) && author !== subject) {
    parts.push({ text: author, strong: true });
    rest = rest.slice(author.length);
  }
  const at = subject === null || subject === '' ? -1 : rest.lastIndexOf(subject);
  if (subject !== null && at >= 0) {
    if (at > 0) parts.push({ text: rest.slice(0, at), strong: false });
    parts.push({ text: subject, strong: true, subject: true });
    rest = rest.slice(at + subject.length);
  }
  if (rest !== '') parts.push({ text: rest, strong: false });
  return parts;
}
