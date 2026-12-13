import { hasForbiddenChars, isWellFormedText, normalizeLabel } from '@balance/schema';

/** Why a typed name is not accepted: nothing typed, too long, or a character the schema refuses. */
export type NameProblem = 'empty' | 'long' | 'chars';

/**
 * Find the reason a typed name fails the schema `label` rule, so a form can say what to fix.
 * Follows the same order as the schema: length, well-formed text, normal form, then characters.
 * Returns null when the name is accepted.
 */
export function nameProblem(raw: string, max: number): NameProblem | null {
  if ([...raw].length > max) return 'long';
  if (!isWellFormedText(raw)) return 'chars';
  const text = normalizeLabel(raw);
  if (text === '') return 'empty';
  if ([...text].length > max) return 'long';
  if (hasForbiddenChars(text, false)) return 'chars';
  return null;
}

/** A name with case, accents and outer spaces ignored, to find a name that is already taken. */
export function nameKey(name: string): string {
  return normalizeLabel(name).normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
}
