import { useReducer, type FormEvent, type RefObject } from 'react';
import { useTask } from './useTask';

/*
 * The Save of every form and confirm sheet: it shows the problems and focuses the first, or runs
 * the save once. Save stays off while it runs and after it worked (the screen leaves); a failed
 * save shows its problem and can be tried again.
 */

/** A field id in the form, or a ref. */
type FocusTarget = string | RefObject<{ focus: () => void } | null>;

/** The field of the first problem (null: none to focus), or the work, which may return a problem. */
export type Attempt<P> = FocusTarget | null | (() => Promise<P | undefined | void>);

export interface Submit<P> {
  /** Save was pressed: forms show their problems from then on. */
  attempted: boolean;
  busy: boolean;
  problem: P | null;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  /** Save without a form event (a sheet's button); a field id has no form to look in. */
  submit: (form?: HTMLFormElement | null) => void;
  /** Another step of the same form (Delete), sharing its busy and problem. */
  run: (work: () => Promise<P | undefined | void>) => void;
  /** The problem is gone, such as when the member types again. */
  reset: () => void;
}

/** For a step whose failure needs no detail: the screen says the change was not saved. */
export const notSaved = (): true => true;

function focus(target: FocusTarget | null, form: HTMLFormElement | null | undefined): void {
  if (target === null) return;
  if (typeof target !== 'string') {
    target.current?.focus();
    return;
  }
  const field = form?.elements.namedItem(target);
  if (field instanceof HTMLElement) field.focus();
}

/** `classify` names the problem of a save that threw; `attempt` runs on each Save. */
export function useSubmit<P>(
  classify: (error: unknown) => P,
  attempt: () => Attempt<P>,
): Submit<P> {
  const task = useTask(classify);
  const [attempted, markAttempted] = useReducer(() => true, false);
  const busy = task.state.kind === 'busy' || task.state.kind === 'done';

  const submit = (form?: HTMLFormElement | null) => {
    if (busy) return;
    markAttempted();
    const next = attempt();
    if (typeof next === 'function') {
      task.run(next);
      return;
    }
    task.reset();
    focus(next, form);
  };

  return {
    attempted,
    busy,
    problem: task.problem,
    onSubmit: (event) => {
      event.preventDefault();
      // A sheet's form is in a portal: its submit must not reach a form of the page behind it.
      event.stopPropagation();
      submit(event.currentTarget);
    },
    submit,
    run: (work) => {
      if (!busy) task.run(work);
    },
    reset: task.reset,
  };
}
