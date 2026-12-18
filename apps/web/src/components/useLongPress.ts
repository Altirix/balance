import { useEffect, useRef } from 'react';

/** Press time that counts as a long press, in milliseconds. */
export const LONG_PRESS_MS = 500;

/** Longest gap between the two taps of a double tap, in milliseconds. */
export const DOUBLE_TAP_MS = 350;

/**
 * A long press on a button: holding it for LONG_PRESS_MS calls `onLongPress` with the target that
 * `bind` was given. The click the browser sends when the finger lifts is then not a tap:
 * `fired()` answers true once for it, so the click handler can skip it.
 */
export function useLongPress<T = void>(onLongPress: (target: T) => void) {
  const timer = useRef<number | null>(null);
  const done = useRef(false);

  const stop = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);

  return {
    /** Pointer handlers for the pressed element. */
    bind: (target: T) => ({
      onPointerDown: () => {
        done.current = false;
        stop();
        timer.current = window.setTimeout(() => {
          done.current = true;
          timer.current = null;
          onLongPress(target);
        }, LONG_PRESS_MS);
      },
      onPointerUp: stop,
      onPointerCancel: stop,
      onPointerLeave: stop,
      onContextMenu: (e: { preventDefault: () => void }) => {
        if (done.current) e.preventDefault();
      },
    }),
    /** True once after a long press: the click that ends it is not a tap. */
    fired: () => {
      const was = done.current;
      done.current = false;
      return was;
    },
  };
}
