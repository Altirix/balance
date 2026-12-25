import { readFileSync } from 'node:fs';
import { act } from '@testing-library/react';
import { Suspense } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lazyScreen, partOnUse, prepareScreen, screensReady } from '../src/app/lazy';
import { createMemoryRouter, RouterProvider, type RouteObject } from '../src/app/router';
import { showFirstScreen } from '../src/app/screen-move';
import { loadsWith, useLiveQuery } from '../src/db/live';
import { resetGroupCreation, useAccountsAvailable } from '../src/features/instance';
import { startTheme } from '../src/features/theme/theme';
import { createStore } from '../src/state/store';

/*
 * A page load shows the boot screen (index.html), then the first screen whole: never a frame in
 * the other theme, a blank page, a loading block, or rows that fill in after the screen shows.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const page = new DOMParser().parseFromString(read('../index.html'), 'text/html');

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

/** What the page shows when the boot screen goes, and how many times it went. */
interface Shown {
  text: string | null;
  loadingBlock: boolean;
}

/** The body of index.html, with a record of what was under the boot screen when it left. */
function loadPage(): { shown: Shown[]; boot: Element } {
  document.body.innerHTML = page.body.innerHTML;
  // Script tags added by innerHTML never run; the app is started by the test instead.
  for (const script of document.body.querySelectorAll('script')) script.remove();
  const boot = document.querySelector('.boot');
  if (boot === null) throw new Error('index.html has no boot screen');
  const shown: Shown[] = [];
  const remove = boot.remove.bind(boot);
  boot.remove = () => {
    const root = document.getElementById('root');
    shown.push({
      text: root?.textContent ?? null,
      loadingBlock: root?.querySelector('[role="status"], .skeleton') != null,
    });
    remove();
  };
  return { shown, boot };
}

let app: Root | null = null;

/** Starts the app as main.tsx does: the first screen drawn behind the boot screen. */
function start(routes: RouteObject[], path: string, boot: Element): Promise<void> {
  const router = createMemoryRouter(routes, { ready: screensReady, initialEntries: [path] });
  const root = document.getElementById('root');
  if (root === null) throw new Error('index.html has no #root');
  const react = createRoot(root);
  app = react;
  return showFirstScreen(
    router.firstScreenReady(),
    () => react.render(<RouterProvider router={router} />),
    boot,
  );
}

afterEach(() => {
  act(() => app?.unmount());
  app = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('first screen of a page load', () => {
  it('shows once its code and its rows are in, never a loading block or an empty list', async () => {
    const { shown, boot } = loadPage();
    const chunk = deferred<{ default: () => React.JSX.Element }>();
    const rows = deferred<string>();
    function Activity() {
      const list = useLiveQuery(() => rows.promise, [], null);
      return <p>{list === null ? 'Activity' : `Activity: ${list}`}</p>;
    }
    const Screen = lazyScreen(() => chunk.promise);

    const started = start([{ path: '/activity', element: <Screen /> }], '/activity', boot);
    await act(async () => chunk.resolve({ default: Activity }));
    expect(document.querySelector('.boot')).not.toBeNull();

    await act(async () => {
      rows.resolve('Lunch, Taxi');
      await started;
    });

    expect(shown).toEqual([{ text: 'Activity: Lunch, Taxi', loadingBlock: false }]);
  });

  it('waits for a server answer a row hangs on, as More waits for Your account', async () => {
    resetGroupCreation();
    const answer = deferred<Response>();
    vi.stubGlobal('fetch', () => answer.promise);
    const { shown, boot } = loadPage();
    function More() {
      return <p>{useAccountsAvailable() ? 'Your groups, Your account' : 'Your groups'}</p>;
    }

    const started = start([{ path: '/more', element: <More /> }], '/more', boot);
    await act(async () => {
      await Promise.resolve();
    });
    expect(document.querySelector('.boot')).not.toBeNull();

    await act(async () => {
      answer.resolve(Response.json({ group_creation: 'open', accounts: true }));
      await started;
    });

    expect(shown).toEqual([{ text: 'Your groups, Your account', loadingBlock: false }]);
  });

  it('waits for the parts a screen of the first load is prepared with', async () => {
    const { shown, boot } = loadPage();
    const chunk = deferred<{ default: () => React.JSX.Element }>();
    const Recently = partOnUse(() => chunk.promise);
    function Balances() {
      return (
        <Suspense fallback="Balances">
          Balances: <Recently />
        </Suspense>
      );
    }
    prepareScreen(Balances, () => Recently.preload());

    const started = start([{ path: '/group', element: <Balances /> }], '/group', boot);
    await act(async () => {
      chunk.resolve({ default: () => <>Lunch</> });
      await started;
    });

    expect(shown).toEqual([{ text: 'Balances: Lunch', loadingBlock: false }]);
  });

  it('waits for any other data handed to loadsWith', async () => {
    const { shown, boot } = loadPage();
    const store = createStore<string | null>(null);
    const work = deferred<void>();
    function Screen() {
      return <p>{store.use() ?? 'Nothing yet'}</p>;
    }
    loadsWith(work.promise.then(() => store.set('Kept answer')));

    const started = start([{ path: '/', element: <Screen /> }], '/', boot);
    await act(async () => {
      work.resolve();
      await started;
    });

    expect(shown).toEqual([{ text: 'Kept answer', loadingBlock: false }]);
  });

  describe('on a connection that never answers', () => {
    beforeEach(() => vi.useFakeTimers());

    it('still shows the app, with its own loading state, within a few seconds', async () => {
      const { shown, boot } = loadPage();
      const Screen = lazyScreen(() => new Promise<never>(() => undefined));
      const started = start([{ path: '/', element: <Screen /> }], '/', boot);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
        await started;
      });

      expect(shown).toHaveLength(1);
      expect(document.querySelector('.boot')).toBeNull();
    });
  });
});

/** A path in a variable: the script has no types, and is run only for what it does. */
const THEME_SCRIPT = '../public/theme.js';

describe('boot screen theme', () => {
  let systemDark = false;

  beforeEach(() => {
    window.localStorage.clear();
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) =>
        ({
          matches: query === '(prefers-color-scheme: dark)' && systemDark,
          media: query,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }) as unknown as MediaQueryList,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    delete document.documentElement.dataset['theme'];
  });

  const picks = [null, 'light', 'dark', 'purple'];
  for (const pick of picks) {
    for (const dark of [false, true]) {
      it(`matches the app with pick ${String(pick)} on a ${dark ? 'dark' : 'light'} system`, async () => {
        systemDark = dark;
        if (pick !== null) window.localStorage.setItem('balance:theme', pick);

        vi.resetModules();
        // Runs public/theme.js as the page does, afresh each time.
        await import(/* @vite-ignore */ THEME_SCRIPT);
        const boot = document.documentElement.dataset['theme'];
        delete document.documentElement.dataset['theme'];
        startTheme();

        expect(boot).toBe(document.documentElement.dataset['theme']);
      });
    }
  }

  it('is set by a script that runs before the page is first drawn', () => {
    const script = page.head.querySelector('script[src="/theme.js"]');
    const firstStyle = page.head.querySelector('link[rel="stylesheet"]');

    expect(script).not.toBeNull();
    expect(script?.hasAttribute('defer') || script?.hasAttribute('async')).toBe(false);
    expect(script?.getAttribute('type')).toBeNull();
    expect(script?.compareDocumentPosition(firstStyle!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
});
