/** Right to left letters or direction controls in a name. */
const RTL_OR_CONTROL =
  /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

/**
 * An item name is text that a member typed (or a reader found). Put between direction isolates
 * (first strong isolate, pop) when it holds right to left letters or direction controls, so it
 * cannot reorder the words of the sentence around it. Plain names stay as they are.
 */
export function isolateRtl(name: string): string {
  return RTL_OR_CONTROL.test(name) ? `\u2068${name}\u2069` : name;
}
