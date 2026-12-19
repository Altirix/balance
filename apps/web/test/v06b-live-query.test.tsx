import 'fake-indexeddb/auto';
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ErrorBoundary } from '../src/app/ErrorBoundary';
import { announce, liveCache, liveCacheFamily, noteRead, useLiveQuery } from '../src/db/live';

/*
 * useLiveQuery (db/live.ts): the result of a query in a component, run again when a store it read
 * changes or when its deps change, and kept in a cache for a component that mounts later.
 */

/** A query over a fake store `notes`: it notes the read and answers with the current text. */
let text = 'first';
const readNotes = (suffix = '') => {
  noteRead('notes');
  return Promise.resolve(`${text}${suffix}`);
};

function Notes({
  suffix,
  cache,
}: {
  suffix: string;
  cache?: ReturnType<typeof liveCache<string>>;
}) {
  const value = useLiveQuery(() => readNotes(suffix), [suffix], 'loading', cache);
  return <p>{value}</p>;
}

afterEach(() => {
  text = 'first';
});

describe('useLiveQuery', () => {
  it('shows the initial value, then the result', async () => {
    render(<Notes suffix="" />);

    expect(screen.getByText('loading')).toBeTruthy();
    expect(await screen.findByText('first')).toBeTruthy();
  });

  it('runs again when a store it read changes', async () => {
    render(<Notes suffix="" />);
    await screen.findByText('first');

    text = 'second';
    act(() => announce(['notes']));

    expect(await screen.findByText('second')).toBeTruthy();
  });

  it('ignores a change of a store it did not read', async () => {
    render(<Notes suffix="" />);
    await screen.findByText('first');

    text = 'second';
    act(() => announce(['other']));
    await act(() => Promise.resolve());

    expect(screen.getByText('first')).toBeTruthy();
  });

  it('keeps the last result while the query for new deps runs', async () => {
    const { rerender } = render(<Notes suffix="" />);
    await screen.findByText('first');

    rerender(<Notes suffix="!" />);

    expect(screen.getByText('first')).toBeTruthy();
    expect(await screen.findByText('first!')).toBeTruthy();
  });

  it('starts a later component from the cached result, without loading', async () => {
    const cache = liveCache<string>();
    const first = render(<Notes suffix="" cache={cache} />);
    await screen.findByText('first');
    first.unmount();

    render(<Notes suffix="" cache={cache} />);

    expect(screen.getByText('first')).toBeTruthy();
  });

  it('drops a cached result once a store it read changes', async () => {
    const cache = liveCacheFamily<string>()('group-a');
    const first = render(<Notes suffix="" cache={cache} />);
    await screen.findByText('first');
    first.unmount();

    announce(['notes']);
    render(<Notes suffix="" cache={cache} />);

    expect(screen.getByText('loading')).toBeTruthy();
  });

  it('throws a failed query in the component', async () => {
    function Failing() {
      useLiveQuery(() => Promise.reject(new Error('read failed')), [], null);
      return <p>reading</p>;
    }
    const caught: unknown[] = [];

    render(
      <ErrorBoundary>
        <Failing />
      </ErrorBoundary>,
      { onCaughtError: (error) => caught.push(error) },
    );

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(caught).toEqual([new Error('read failed')]);
  });
});
