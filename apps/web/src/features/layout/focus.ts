/**
 * A ref that focuses its element once, when it mounts: a step that opens in place (a review, the
 * share step) moves focus to its heading so a screen reader starts there. One function for every
 * screen, so React never sees a new ref and focuses again on a later render.
 */
export function focusOnMount(element: HTMLElement | null): void {
  element?.focus();
}
