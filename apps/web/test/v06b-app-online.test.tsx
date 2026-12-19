import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { resetSyncStatus, syncInputs } from '../src/state/sync-status';

/** App (app/App.tsx) follows the browser's online state while it is mounted. */

afterEach(() => {
  vi.restoreAllMocks();
  resetSyncStatus();
});

function renderApp() {
  const router = createMemoryRouter([{ path: '/', element: <p>home</p> }], {
    initialEntries: ['/'],
  });
  return render(<App router={router} />);
}

describe('App online state', () => {
  it('reads the online state of the browser when it opens', () => {
    // Arrange
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);

    // Act
    renderApp();

    // Assert
    expect(syncInputs.get().online).toBe(false);
  });

  it('follows the online event, and stops once it is closed', () => {
    // Arrange
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    const view = renderApp();
    act(() => window.dispatchEvent(new Event('online')));
    const whileOpen = syncInputs.get().online;

    // Act
    view.unmount();
    act(() => window.dispatchEvent(new Event('offline')));

    // Assert
    expect(whileOpen).toBe(true);
    expect(syncInputs.get().online).toBe(true);
  });
});
