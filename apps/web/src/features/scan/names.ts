import { needsName, printedKey } from '@balance/core';
import type { ItemLineDraft, ItemsDraft } from '../expenses/split';

// The names of a reading that the app could not work out, for the LLM to fill in.

/** The printed names that still need a readable one, each once. */
export function namesToAsk(items: ItemsDraft): string[] {
  const printed = items.lines.flatMap((line) =>
    line.printed !== undefined && line.namedBy === undefined && needsName(line.printed)
      ? [line.printed]
      : [],
  );
  return [...new Map(printed.map((name) => [printedKey(name), name])).values()];
}

/** `items` with the names the LLM gave for `asked`; a name changed meanwhile stays. */
export function withAskedNames(
  items: ItemsDraft,
  asked: readonly string[],
  names: readonly (string | null)[],
): ItemsDraft {
  const given = new Map(asked.map((printed, i) => [printedKey(printed), names[i] ?? null]));
  const named = (line: ItemLineDraft): ItemLineDraft => {
    const parts = line.parts === undefined ? {} : { parts: line.parts.map(named) };
    const name = line.printed === undefined ? null : given.get(printedKey(line.printed));
    if (name == null || line.namedBy !== undefined) return { ...line, ...parts };
    return { ...line, ...parts, name, namedBy: 'llm' };
  };
  return { ...items, lines: items.lines.map(named) };
}
