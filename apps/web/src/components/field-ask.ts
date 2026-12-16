/**
 * An empty required field with an error asks in place (person's pick B, 16 Dec): its placeholder
 * becomes the ask ("Enter a description") in red, its label turns red, and the error line under it
 * is kept for screen readers only. A field that has text keeps its visible error line, since a
 * placeholder is hidden then.
 */
export interface FieldAsk {
  /** The ask in place of the placeholder, or null when the field shows its error line. */
  placeholder: string | null;
  /** Class for the input: the red placeholder. */
  input: string;
  /** Class for the label. */
  label: string;
  /** Class for the error line: visible, or for screen readers only. */
  error: string;
}

export function fieldAsk(
  value: string,
  error: string | null | undefined,
  ask: string | undefined,
): FieldAsk {
  const asking = Boolean(error) && ask !== undefined && value.trim() === '';
  return {
    placeholder: asking ? (ask ?? null) : null,
    input: asking ? 'field-ask' : '',
    label: asking ? 'field-ask__label' : '',
    error: asking ? 'sr-only' : 'field__error',
  };
}

/** Joins class names, leaving out empty ones. */
export function classes(...names: (string | false | null | undefined)[]): string {
  return names.filter(Boolean).join(' ');
}
