import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { BottomSheet } from '../src/components/BottomSheet';
import { useModal } from '../src/components/useModal';

/*
 * A sheet slides down as it closes (components/sheet-leave.ts, styles/motion.css): a copy nobody
 * can reach stays for the slide, then goes. jsdom runs no animations, so a fake slide stands in
 * and the test says when it ends.
 */

function Sheet({ onClose }: { onClose: () => void }) {
  const modal = useModal(onClose, false);
  return (
    <BottomSheet modal={modal} titleId="t" title="Category" closeLabel="Close" onClose={onClose}>
      <p>Food</p>
    </BottomSheet>
  );
}

function Page() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Pick a category
      </button>
      {open && <Sheet onClose={() => setOpen(false)} />}
    </>
  );
}

/** Stands in for the browser's animations: every slide ends when `end` is called. */
function fakeSlides() {
  let end = () => {};
  const finished = new Promise<void>((resolve) => {
    end = resolve;
  });
  const slide = { finished } as unknown as Animation;
  document.getAnimations = () => [slide];
  Element.prototype.getAnimations = () => [slide];
  return { end: () => end() };
}

afterEach(() => {
  Reflect.deleteProperty(document, 'getAnimations');
  Reflect.deleteProperty(Element.prototype, 'getAnimations');
});

describe('a closing sheet', () => {
  it('stays on screen for its slide, out of reach, and goes when the slide ends', async () => {
    const slides = fakeSlides();
    render(<Page />);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('Food').closest('[aria-hidden="true"]')).not.toBeNull();
    await act(async () => slides.end());
    expect(screen.queryByText('Food')).not.toBeInTheDocument();
  });

  it('lets the page be used while it slides away', async () => {
    const slides = fakeSlides();
    render(<Page />);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(screen.getByText('Food').closest('[inert]')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Pick a category' })).toBeEnabled();
    await act(async () => slides.end());
  });

  it('goes at once where the browser draws no animations', () => {
    render(<Page />);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(screen.queryByText('Food')).not.toBeInTheDocument();
  });
});
