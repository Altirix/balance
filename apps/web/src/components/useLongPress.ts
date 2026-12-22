import { useEffect, useRef } from 'react';
import { useOwned } from '../state/store';

/** One timeout at a time: a new start replaces the last one. */
function createTimer() {
  let id: number | null = null;
  const stop = () => {
    if (id !== null) window.clearTimeout(id);
    id = null;
  };
  const start = (run: () => void, ms: number) => {
    stop();
    id = window.setTimeout(() => {
      id = null;
      run();
    }, ms);
  };
  return { start, stop };
}

/** A timeout of this component, stopped when it goes. */
export function useTimer() {
  const timer = useOwned(createTimer);
  useEffect(() => timer.stop, [timer]);
  return timer;
}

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
  const { start, stop } = useTimer();
  const done = useRef(false);

  return {
    bind: (target: T) => ({
      onPointerDown: () => {
        done.current = false;
        start(() => {
          done.current = true;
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
