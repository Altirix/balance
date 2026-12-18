import { useCallback, useRef, type Dispatch, type SetStateAction } from 'react';

/** How far below the screen an element counts as near, in pixels: about a phone screen's worth. */
export const NEAR_VIEW_MARGIN_PX = 800;

/**
 * A ref for an element that calls `onNear` once when the element comes within
 * {@link NEAR_VIEW_MARGIN_PX} of the bottom of the screen. Long lists put it on their "Show more"
 * button, so more rows load while scrolling and the button is rarely seen; it still works by tap,
 * by keyboard and where the browser cannot watch the screen.
 *
 * `round` changes each time the list grows: the ref then watches again, so a list that is still
 * too short to reach past the screen keeps loading. Within one round `onNear` runs at most once.
 */
export function useNearView<T extends Element>(onNear: () => void, round: unknown) {
  const observer = useRef<IntersectionObserver | null>(null);
  return useCallback(
    (el: T | null) => {
      observer.current?.disconnect();
      observer.current = null;
      if (el === null || typeof IntersectionObserver === 'undefined') return;
      const watch = new IntersectionObserver(
        (entries) => {
          if (!entries.some((e) => e.isIntersecting)) return;
          watch.disconnect();
          onNear();
        },
        { rootMargin: `0px 0px ${NEAR_VIEW_MARGIN_PX}px 0px` },
      );
      watch.observe(el);
      observer.current = watch;
    },
    // A new `round` gives a new ref, so React detaches the old one and attaches this one.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `round` is the point: see above.
    [onNear, round],
  );
}

/**
 * A long list's "show more": `more` adds `step` to how many rows show, and `ref` (for the list's
 * "Show more" button) does the same each time the button comes near the screen while scrolling.
 */
export function useMoreOnScroll<T extends Element>(
  setLimit: Dispatch<SetStateAction<number>>,
  step: number,
  limit: number,
) {
  const more = useCallback(() => setLimit((n) => n + step), [setLimit, step]);
  return { more, ref: useNearView<T>(more, limit) };
}
