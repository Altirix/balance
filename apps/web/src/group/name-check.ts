import { hasForbiddenChars, isWellFormedText, normalizeLabel } from '@balance/schema';

export type NameProblem = 'empty' | 'long' | 'chars';

/** Why a typed name fails the schema `label` rule, checked in the schema's order, or null. */
export function nameProblem(raw: string, max: number): NameProblem | null {
  if ([...raw].length > max) return 'long';
  if (!isWellFormedText(raw)) return 'chars';
  const text = normalizeLabel(raw);
  if (text === '') return 'empty';
  if ([...text].length > max) return 'long';
  if (hasForbiddenChars(text, false)) return 'chars';
  return null;
}

/** Case, accents and outer spaces ignored, to find a name already taken. */
export function nameKey(name: string): string {
  return normalizeLabel(name).normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
}
