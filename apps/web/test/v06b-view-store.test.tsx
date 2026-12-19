import { act, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { printPathFor, YourData } from '../src/features/export';
import { ViewStore, useOwned, useView } from '../src/state/view-store';

/** ViewStore, useView and useOwned (state/view-store.ts), and the Your data visit store. */

class Counter extends ViewStore<{ count: number; label: string }> {
  constructor() {
    super({ count: 0, label: 'start' });
  }
  readonly add = () => this.show({ count: this.snapshot().count + 1 });
}

let made: Counter[] = [];

function CounterView({ group }: { group: string }) {
  const counter = useOwned(() => {
    const next = new Counter();
    made.push(next);
    return next;
  }, group);
  const view = useView(counter);
  return (
    <p>
      {view.label} {view.count}
    </p>
  );
}

describe('ViewStore', () => {
  it('changes only the fields given and keeps the rest', () => {
    // Arrange
    const counter = new Counter();

    // Act
    counter.add();

    // Assert
    expect(counter.snapshot()).toEqual({ count: 1, label: 'start' });
  });

  it('shows a change in the component that reads it', () => {
    // Arrange
    made = [];
    render(<CounterView group="a" />);

    // Act
    act(() => made[0]?.add());

    // Assert
    expect(screen.getByText('start 1')).toBeTruthy();
  });

  it('keeps one store across renders and makes a new one for a new key', () => {
    // Arrange
    made = [];
    const view = render(<CounterView group="a" />);
    act(() => made[0]?.add());

    // Act
    view.rerender(<CounterView group="a" />);
    const kept = made.length;
    view.rerender(<CounterView group="b" />);

    // Assert
    expect(kept).toBe(1);
    expect(made).toHaveLength(2);
    expect(screen.getByText('start 0')).toBeTruthy();
  });
});

describe('Your data visit', () => {
  it('changes one end of the custom period and keeps the other', () => {
    // Arrange
    const data = new YourData();
    data.setCustom('from', '2026-01-01');

    // Act
    data.setCustom('to', '2026-01-31');

    // Assert
    expect(data.snapshot().custom).toEqual({ from: '2026-01-01', to: '2026-01-31' });
  });

  it('reports a download that fails, and clears it on the next one', async () => {
    // Arrange
    const data = new YourData();
    data.download(() => Promise.reject(new Error('no')), 'x.csv');
    await Promise.resolve();
    await Promise.resolve();
    const failed = data.snapshot().failed;

    // Act
    data.download(() => new Promise<string>(() => undefined), 'x.csv');

    // Assert
    expect(failed).toBe(true);
    expect(data.snapshot().failed).toBe(false);
  });

  it('puts only the ends of the period that are set in the print address', () => {
    // Arrange
    const ranges = [
      { from: null, to: null },
      { from: '2026-01-01', to: null },
      { from: '2026-01-01', to: '2026-01-31' },
    ];

    // Act
    const paths = ranges.map(printPathFor);

    // Assert
    expect(paths).toEqual([
      '/more/export/print',
      '/more/export/print?from=2026-01-01',
      '/more/export/print?from=2026-01-01&to=2026-01-31',
    ]);
  });
});
