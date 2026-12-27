import { needsName, printedKey } from '@balance/core';
import { askItemNames } from '../../api/scan';
import type { GroupAuth } from '../../api/client';
import { createStore } from '../../state/store';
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

/** What the LLM answered since the app opened, so that no name is asked for twice. */
const answers = createStore<ReadonlyMap<string, string | null>>(new Map());

const answerKey = (groupId: string, printed: string) => `${groupId} ${printedKey(printed)}`;

/** The LLM's name for a printed one: null when it does not know it, undefined when not asked. */
export function useNameAnswers(groupId: string): (printed: string) => string | null | undefined {
  const given = answers.use();
  return (printed) => given.get(answerKey(groupId, printed));
}

/** A readable name or null for each of `names`, in order. Only those not asked before are sent. */
export async function answerNames(
  groupId: string,
  auth: GroupAuth,
  names: readonly string[],
): Promise<(string | null)[]> {
  const isNew = names.filter((name) => !answers.get().has(answerKey(groupId, name)));
  if (isNew.length > 0) {
    const given = await askItemNames(groupId, auth, isNew);
    const added = isNew.map((name, i) => [answerKey(groupId, name), given[i] ?? null] as const);
    answers.set((known) => new Map([...known, ...added]));
  }
  return names.map((name) => answers.get().get(answerKey(groupId, name)) ?? null);
}
