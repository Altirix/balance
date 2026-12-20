import { normalizeLabel } from '@balance/schema';

/** Case, accents and outer spaces ignored, to find a name already taken. */
export function nameKey(name: string): string {
  return normalizeLabel(name).normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
}
