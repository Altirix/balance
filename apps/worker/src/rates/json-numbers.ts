/**
 * Keeps JSON numbers as the text the provider sent. `JSON.parse` turns `1.10` into the float 1.1
 * and `0.1234567890123` into a float that prints differently, so a rate would change digits on
 * a round trip. This scanner puts every number token that is outside a string in quotes; then
 * `JSON.parse` yields strings with the exact digits. Strings are copied as they are. Input that
 * is not valid JSON stays invalid and `JSON.parse` throws.
 */
const NUMBER = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;

/** Returns `text` with every number token in quotes. */
export function quoteNumbers(text: string): string {
  const parts: string[] = [];
  let copyFrom = 0;
  let i = 0;
  while (i < text.length) {
    const ch = text.charCodeAt(i);
    if (ch === 0x22) {
      // A string: skip to its closing quote, honouring backslash escapes.
      i += 1;
      while (i < text.length && text.charCodeAt(i) !== 0x22) {
        i += text.charCodeAt(i) === 0x5c ? 2 : 1;
      }
      i += 1;
    } else if (ch === 0x2d || (ch >= 0x30 && ch <= 0x39)) {
      NUMBER.lastIndex = i;
      const m = NUMBER.exec(text);
      if (m === null) {
        i += 1;
        continue;
      }
      parts.push(text.slice(copyFrom, i), `"${m[0]}"`);
      i += m[0].length;
      copyFrom = i;
    } else {
      i += 1;
    }
  }
  parts.push(text.slice(copyFrom));
  return parts.join('');
}

/** Parses JSON with every number as a string of its exact source text. Throws on invalid JSON. */
export function parseJsonKeepingNumbers(text: string): unknown {
  return JSON.parse(quoteNumbers(text));
}
