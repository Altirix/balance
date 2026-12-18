/*
 * A sheet slides down as it closes (styles/motion.css). React takes the sheet out of the page at
 * once, so a copy that nobody can reach stays in its place for the slide and goes when it ends.
 * Every way a sheet closes (×, the backdrop, Escape, a pick, a save) goes through here. React keeps
 * a controlled field's value in its attribute, so the copy shows what was typed.
 */

const LEAVING = 'sheet-backdrop--leaving';

function sheetsMove(): boolean {
  return (
    typeof document.getAnimations === 'function' &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Given a sheet as it opens, returns what to run once it has closed: shows the closing slide when
 * the sheet sits on a backdrop and has really gone (not React's test remount in development).
 */
export function leaveSheet(sheet: HTMLElement | null): () => void {
  const backdrop = sheet?.parentElement;
  const home = backdrop?.parentElement;
  if (backdrop?.classList.contains('sheet-backdrop') !== true || home == null) return () => {};
  return () => {
    if (backdrop.isConnected || !home.isConnected || !sheetsMove()) return;
    const copy = backdrop.cloneNode(true);
    if (!(copy instanceof HTMLElement)) return;
    copy.classList.add(LEAVING);
    copy.setAttribute('inert', '');
    copy.setAttribute('aria-hidden', 'true');
    home.append(copy);
    const slides = copy.getAnimations({ subtree: true }).map((slide) => slide.finished);
    const drop = () => copy.remove();
    void Promise.allSettled(slides).then(drop, drop);
  };
}
