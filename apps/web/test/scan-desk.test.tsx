import { render, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeskFrame, useDesk } from '../src/screens/scan/ScanDesk';

/** A window as wide as the desktop boards, or a phone. */
function windowWide(matches: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

afterEach(() => vi.unstubAllGlobals());

function frame(openId: string | null) {
  const desk = renderHook(() => useDesk(openId)).result.current;
  return render(
    <DeskFrame desk={desk} openId={openId} pane={null} head={<p>People</p>}>
      <p>List</p>
    </DeskFrame>,
  ).container;
}

describe('DeskFrame', () => {
  it('puts the head over the list, with a column for the open item', () => {
    windowWide(true);
    const closed = frame(null);
    const grid = closed.querySelector('.scan-desk');
    expect(grid?.querySelector('.scan-desk__head')).toHaveTextContent('People');
    expect(grid?.querySelector('.scan-desk__list')).toHaveTextContent('List');
    expect(grid?.querySelector('.scan-desk__item')).toHaveAttribute('hidden');
    expect(frame('a').querySelector('.scan-desk__item')).not.toHaveAttribute('hidden');
  });

  it('puts what needs a look in the right column, over the open item', () => {
    windowWide(true);
    const desk = renderHook(() => useDesk('a')).result.current;
    const { container } = render(
      <DeskFrame desk={desk} openId="a" pane={null} side={<p>Total check</p>}>
        <p>List</p>
      </DeskFrame>,
    );
    const side = container.querySelector('.scan-desk__side');
    expect(side?.firstElementChild).toHaveTextContent('Total check');
    expect(side?.lastElementChild).toHaveClass('scan-desk__item');
  });

  it('is just the head and the list on a phone', () => {
    windowWide(false);
    const phone = frame('a');
    expect(phone.querySelector('.scan-desk')).toBeNull();
    expect(phone).toHaveTextContent('PeopleList');
  });
});
