import type { PresetRecord } from '@balance/core';

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Natural order of names: "Preset 2" comes before "Preset 10". */
export function naturalCompare(a: string, b: string): number {
  return collator.compare(a, b);
}

/** Presets in natural name order. The input is not changed. */
export function sortPresets(presets: readonly PresetRecord[]): PresetRecord[] {
  return [...presets].sort(
    (a, b) => naturalCompare(a.data.name, b.data.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}
