/*
 * Form error messages from one template: the field's label, a colon, then what to do, as in
 * "Amount: enter a number above 0.". Each rule is written once, so a rule reads the same on
 * every form.
 */

/** What to do, for each rule a field can break. */
export const rule = {
  aboveZero: 'enter a number above 0.',
  tooLarge: 'this number is too large.',
  oneTooLarge: 'one amount is too large.',
  oneInvalid: 'one amount is not valid. Check the numbers.',
  positive: 'use positive numbers.',
  twice: 'a member appears twice. Remove the copy.',
  choosePayer: 'choose who paid.',
  payersSum: 'the payer amounts do not add up to the total.',
  validDate: 'enter a valid date.',
  plainText: 'remove hidden or special characters. Use plain letters, numbers, and emoji.',
  maxChars: (max: number) => `use ${max} characters or fewer.`,
};

/** "Amount: enter a number above 0.". */
export function fieldError(field: string, what: string): string {
  return `${field}: ${what}`;
}

/** The messages of one field, each rule with the field's label in front. */
export function onField<K extends string>(
  field: string,
  rules: Record<K, string>,
): Record<K, string> {
  const out = {} as Record<K, string>;
  for (const key of Object.keys(rules) as K[]) out[key] = fieldError(field, rules[key]);
  return out;
}
