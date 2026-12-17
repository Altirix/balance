import { act, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Toast, TOAST_MS } from '../src/components/Toast';

/* The toast: a "done" message that floats over the page and leaves on its own. */

function Host({ first }: { first: string | null }) {
  const [message, setMessage] = useState(first);
  return (
    <>
      <button type="button" onClick={() => setMessage('The category Pets was restored.')}>
        Restore
      </button>
      <Toast message={message} onDone={() => setMessage(null)} />
    </>
  );
}

describe('Toast', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads the message out and takes it away after a few seconds', () => {
    // Arrange
    render(<Host first="The category Surf was deleted." />);
    expect(screen.getByRole('status')).toHaveTextContent('The category Surf was deleted.');

    // Act
    act(() => vi.advanceTimersByTime(TOAST_MS));

    // Assert
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('keeps the live region when empty, so a later message is read out', () => {
    // Arrange
    render(<Host first={null} />);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();

    // Act
    act(() => screen.getByRole('button', { name: 'Restore' }).click());

    // Assert
    expect(screen.getByRole('status')).toHaveTextContent('The category Pets was restored.');
  });
});
