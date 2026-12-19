/** A step that opens in place moves focus to its heading. One function, so React never re-runs it. */
export function focusOnMount(element: HTMLElement | null): void {
  element?.focus();
}
