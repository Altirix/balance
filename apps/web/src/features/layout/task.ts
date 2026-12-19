// eslint-disable-next-line no-restricted-imports -- the one effect of the people and group screens: each async load or watch goes through useAsyncEffect
import { useEffect, useReducer, useRef } from 'react';

/*
 * A step a screen runs (save, sign in, copy...) is in one of four states, so it cannot be busy and
 * failed at once; and the effect that loads what a screen shows.
 */

type TaskState<P> =
  { kind: 'idle' } | { kind: 'busy' } | { kind: 'done' } | { kind: 'failed'; problem: P };

/** Only the latest run may end the step. */
type TaskEvent<P> = { run: number } & (
  { kind: 'start' } | { kind: 'succeed' } | { kind: 'fail'; problem: P } | { kind: 'reset' }
);

interface Tracked<P> {
  state: TaskState<P>;
  run: number;
}

function next<P>(current: Tracked<P>, event: TaskEvent<P>): Tracked<P> {
  switch (event.kind) {
    case 'start':
      return { state: { kind: 'busy' }, run: event.run };
    case 'reset':
      return { state: { kind: 'idle' }, run: event.run };
    case 'succeed':
      // A later run, or a reset while this one ran, wins: the screen already moved on.
      return event.run === current.run ? { state: { kind: 'done' }, run: event.run } : current;
    case 'fail':
      return event.run >= current.run
        ? { state: { kind: 'failed', problem: event.problem }, run: event.run }
        : current;
  }
}

export interface Task<P> {
  state: TaskState<P>;
  busy: boolean;
  problem: P | null;
  /**
   * Runs `work`. A thrown error becomes `classify(error)`; a problem that `work` returns fails the
   * step without an error. A later run or a reset drops the end of this one.
   */
  run: (work: () => Promise<P | undefined | void>) => void;
  /** `run`, for a caller that waits: resolves once the step ended, never rejects. */
  runAsync: (work: () => Promise<P | undefined | void>) => Promise<void>;
  /** A problem found before any work, such as a field that is not filled in. */
  fail: (problem: P) => void;
  reset: () => void;
}

/** `classify` names the problem of an error that the step threw. */
export function useTask<P>(classify: (error: unknown) => P): Task<P> {
  const [{ state }, dispatch] = useReducer(next<P>, { state: { kind: 'idle' }, run: 0 });
  const runs = useRef(0);
  const runAsync = (work: () => Promise<P | undefined | void>) => {
    const run = ++runs.current;
    dispatch({ kind: 'start', run });
    return work().then(
      (problem) =>
        dispatch(problem === undefined ? { kind: 'succeed', run } : { kind: 'fail', run, problem }),
      (error: unknown) => dispatch({ kind: 'fail', run, problem: classify(error) }),
    );
  };
  return {
    state,
    busy: state.kind === 'busy',
    problem: state.kind === 'failed' ? state.problem : null,
    run: (work) => {
      runAsync(work).catch(reportError);
    },
    runAsync,
    fail: (problem) => dispatch({ kind: 'fail', run: ++runs.current, problem }),
    reset: () => dispatch({ kind: 'reset', run: ++runs.current }),
  };
}

/**
 * Runs `effect` on open and when a dep changes. The signal aborts on close or a dep change, so a
 * late answer is dropped. An uncaught error is reported, never thrown in the screen.
 */
export function useAsyncEffect(
  effect: (signal: AbortSignal) => Promise<void> | void,
  deps: readonly unknown[],
): void {
  useEffect(() => {
    const stop = new AbortController();
    const running = effect(stop.signal);
    if (running instanceof Promise) running.catch(reportError);
    return () => stop.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the caller's deps
  }, deps);
}
