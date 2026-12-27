import { render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  heldPictureCount,
  holdPicture,
  pictureBitmap,
  useHeldPictures,
} from '../src/features/receipt-pictures/bitmap';
import { PeekCanvas } from '../src/screens/receipt-pictures/PeekCanvas';

/*
 * Decoded receipt pictures are closed when the last holder lets go: the scan flow, the saved
 * expense, the peek, and the viewer each hold what they show (02 Architecture 13.5).
 */

/** A canvas stands in for the bitmap: the test DOM can draw it, and it gets a `close`. */
interface FakeBitmap {
  canvas: HTMLCanvasElement;
  close: ReturnType<typeof vi.fn>;
  from: Blob;
}

let made: FakeBitmap[] = [];

beforeEach(() => {
  made = [];
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn((from: Blob) => {
      const canvas = document.createElement('canvas');
      canvas.width = 100;
      canvas.height = 300;
      const close = vi.fn();
      made.push({ canvas, close, from });
      return Promise.resolve(Object.assign(canvas, { close }));
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const closedOf = (blob: Blob) =>
  made.filter((b) => b.from === blob).map((b) => b.close.mock.calls.length > 0);

describe('holdPicture', () => {
  it('decodes once for every holder and closes after the last release', async () => {
    const image = new Blob(['a']);
    const first = holdPicture(image);
    const second = holdPicture(image);
    expect(await pictureBitmap(image)).toBe(await pictureBitmap(image));
    expect(made).toHaveLength(1);
    first();
    first();
    await Promise.resolve();
    expect(closedOf(image)).toEqual([false]);
    second();
    await waitFor(() => expect(closedOf(image)).toEqual([true]));
    expect(heldPictureCount()).toBe(0);
    // Held again: a new decode.
    const again = holdPicture(image);
    await pictureBitmap(image);
    expect(made).toHaveLength(2);
    again();
  });
});

describe('useHeldPictures', () => {
  it('lets go of a picture that leaves the list, keeps the rest, and all on unmount', async () => {
    const [a, b, c] = [new Blob(['a']), new Blob(['b']), new Blob(['c'])];
    const view = renderHook(({ list }) => useHeldPictures(list), {
      initialProps: { list: [a, b, null] as (Blob | null)[] },
    });
    await pictureBitmap(a);
    await pictureBitmap(b);
    expect(heldPictureCount()).toBe(2);
    view.rerender({ list: [b, c] });
    await pictureBitmap(c);
    await waitFor(() => expect(closedOf(a)).toEqual([true]));
    expect(closedOf(b)).toEqual([false]);
    // The kept picture was never decoded twice.
    expect(made.filter((m) => m.from === b)).toHaveLength(1);
    view.unmount();
    await waitFor(() => expect([...closedOf(b), ...closedOf(c)]).toEqual([true, true]));
    expect(heldPictureCount()).toBe(0);
  });
});

describe('the peek', () => {
  it('closes the decode and empties its canvas when it goes away', async () => {
    const image = new Blob(['strip']);
    const view = render(
      <PeekCanvas
        target={{
          picture: { image, width: 100, height: 300 },
          index: 0,
          box: { x0: 0.1, y0: 0.2, x1: 0.9, y1: 0.3 },
        }}
      />,
    );
    const canvas = view.getByTestId('line-peek-canvas') as HTMLCanvasElement;
    await waitFor(() => expect(made).toHaveLength(1));
    view.unmount();
    await waitFor(() => expect(closedOf(image)).toEqual([true]));
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
  });
});
