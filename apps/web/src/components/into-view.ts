/** Scrolls to an element: `nearest` moves only as far as needed, `start` puts it at the top. */
function scrollTo(element: Element | null, block: ScrollLogicalPosition) {
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  element?.scrollIntoView?.({ block, behavior: still ? 'auto' : 'smooth' });
}

/*
 * As a ref that a list gives to one of its rows: the row comes into view when it comes to be the
 * one (the open row, the item a search found).
 */
export const bringIntoView = (row: Element | null) => scrollTo(row, 'nearest');
export const snapToTop = (row: Element | null) => scrollTo(row, 'start');
export const snapToMiddle = (row: Element | null) => scrollTo(row, 'center');
