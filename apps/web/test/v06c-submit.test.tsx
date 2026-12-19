import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRef, type RefObject } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { notSaved, useSubmit, type Attempt } from '../src/features/layout/submit';
import { t } from '../src/i18n';
import { BudgetSheet } from '../src/screens/categories/BudgetSheet';

/** A promise and the function that settles it, for a save that ends when the test says. */
function later() {
  let settle: (fail?: boolean) => void = () => undefined;
  const promise = new Promise<void>((resolve, reject) => {
    settle = (fail) => (fail === true ? reject(new Error('no')) : resolve());
  });
  return { promise, settle };
}

let seen: { attempted: boolean; busy: boolean; problem: true | null } | null = null;

/** A form with two fields; `attempt` decides each Save. */
function Form({
  attempt,
}: {
  attempt: (second: RefObject<HTMLInputElement | null>) => Attempt<true>;
}) {
  const second = useRef<HTMLInputElement>(null);
  const saving = useSubmit(notSaved, () => attempt(second));
  seen = { attempted: saving.attempted, busy: saving.busy, problem: saving.problem };
  return (
    <form aria-label="form" onSubmit={saving.onSubmit} noValidate>
      <input id="first" aria-label="first" />
      <input aria-label="second" ref={second} />
      <button type="submit">Save</button>
    </form>
  );
}

const save = () => fireEvent.submit(screen.getByRole('form'));

describe('useSubmit', () => {
  it('shows the problems and focuses the first field by its id, without saving', () => {
    render(<Form attempt={() => 'first'} />);
    expect(seen?.attempted).toBe(false);

    save();

    expect(seen?.attempted).toBe(true);
    expect(document.activeElement).toBe(screen.getByLabelText('first'));
  });

  it('focuses a field given by its ref', () => {
    render(<Form attempt={(second) => second} />);
    save();
    expect(document.activeElement).toBe(screen.getByLabelText('second'));
  });

  it('saves once while a save runs, and stays busy after it worked', async () => {
    const step = later();
    const work = vi.fn(() => step.promise);
    render(<Form attempt={() => work} />);

    save();
    save();
    expect(work).toHaveBeenCalledTimes(1);
    expect(seen?.busy).toBe(true);

    await act(async () => step.settle());
    expect(seen).toEqual({ attempted: true, busy: true, problem: null });
  });

  it('shows a failed save, and a new Save clears it', async () => {
    const steps = [later(), later()];
    let run = 0;
    render(<Form attempt={() => () => (steps[run++] ?? later()).promise} />);

    save();
    await act(async () => steps[0]?.settle(true));
    expect(seen).toEqual({ attempted: true, busy: false, problem: true });

    save();
    expect(seen).toEqual({ attempted: true, busy: true, problem: null });
  });

  it('fails with a problem the work returns, without an error', async () => {
    render(<Form attempt={() => async () => true} />);
    await act(async () => save());
    expect(seen).toEqual({ attempted: true, busy: false, problem: true });
  });
});

describe('a sheet form on useSubmit (BudgetSheet)', () => {
  it('saves once when Save is pressed again while the save runs', async () => {
    const step = later();
    const target = { amount: 1000, save: vi.fn(() => step.promise), remove: null };
    render(
      <BudgetSheet
        group
        name=""
        currency="GBP"
        target={target}
        spent={0}
        onDone={() => undefined}
        onClose={() => undefined}
      />,
    );
    const form = screen
      .getByRole('button', { name: t.categories.budgetSheet.save })
      .closest('form');
    if (form === null) throw new Error('no form');

    fireEvent.submit(form);
    fireEvent.submit(form);

    expect(target.save).toHaveBeenCalledTimes(1);
    await act(async () => step.settle());
  });
});
