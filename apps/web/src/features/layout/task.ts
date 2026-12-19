// eslint-disable-next-line no-restricted-imports -- the one effect of the people and group screens: each async load or watch goes through useAsyncEffect
import { useEffect, useReducer, useRef } from 'react';

/*
 * The state of a step that a screen runs (save, sign in, copy...) and the effect that loads what a
 * screen shows. Screens keep no busy or failed flags of their own: a step is in one of four states,
 * so a step cannot be busy and failed at once.
 */

/** Where a step is: not run yet, running, done, or failed with a problem. */
type TaskState<P> =
  { kind: 'idle' } | { kind: 'busy' } | { kind: 'done' } | { kind: 'failed'; problem: P };

/** A change of the step, from run `run`. Only the latest run may end it. */
type TaskEvent<P> = { run: number } & (
  { kind: 'start' } | { kind: 'succeed' } | { kind: 'fail'; problem: P } | { kind: 'reset' }
);

interface Tracked<P> {
  state: TaskState<P>;
  /** The latest run: a start, a reset or a problem found before any work. */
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
  /** True while the step runs. */
  busy: boolean;
  /** The problem of the last step, or null. */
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
  /** Back to idle: the problem is gone. */
  reset: () => void;
}

/** A step of a screen. `classify` names the problem of an error that the step threw. */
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
 * Runs `effect` when the screen opens and again when a dep changes. The signal aborts when the
 * screen closes or the deps change, so a late answer is dropped. An error the effect does not
 * catch is reported, never thrown in the screen.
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
