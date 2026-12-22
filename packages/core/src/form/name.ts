import {
  hasForbiddenChars,
  isWellFormedText,
  MAX_TITLE_LENGTH,
  normalizeLabel,
} from '@balance/schema';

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

export type TitleError = 'title' | 'titleLong' | 'titleChars';

/** The description of an expense, a recurring bill or a scanned receipt. */
export function titleErrorOf(text: string): TitleError | null {
  const title = text.trim();
  if (title === '') return 'title';
  if ([...title].length > MAX_TITLE_LENGTH) return 'titleLong';
  return nameProblem(title, MAX_TITLE_LENGTH) === 'chars' ? 'titleChars' : null;
}
