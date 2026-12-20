import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createMemoryRouter,
  Outlet,
  RouterProvider,
  type RouteObject,
  type RouterOptions,
} from '../src/app/router';
import { stepsOf, swapContent, swapSide } from '../src/app/screen-move';
import { useLiveQuery } from '../src/db/live';
import { toggleTheme } from '../src/features/theme/theme';

/*
 * Moving between screens (app/router.tsx, styles/motion.css): each move is a view transition marked
 * on <html> with its direction, so the stylesheet can slide deeper screens in and fade tabs. jsdom
 * has no view transitions, so a fake records what each move would draw.
 */

interface Move {
  /** The direction marked on <html> when the move started. */
  direction: string | undefined;
  /** The text on screen when the browser would take the new picture. */
  drawn: string;
}

function fakeViewTransitions({ skipped = false } = {}): Move[] {
  const moves: Move[] = [];
  document.startViewTransition = (update) => {
    const direction = document.documentElement.dataset['nav'];
    const run = typeof update === 'function' ? update : update?.update;
    const done = Promise.resolve(run?.()).then(() => {
      moves.push({ direction, drawn: document.body.textContent });
    });
    return {
      finished: done,
      // A move cut short by the next one: the browser rejects `ready`.
      ready: skipped ? Promise.reject(new Error('Transition was skipped')) : done,
      updateCallbackDone: done,
      skipTransition: () => undefined,
      types: new Set<string>(),
    };
  };
  return moves;
}

/** A screen whose list comes from a query that answers when the test says so. */
let answer: (rows: string) => void = () => {};
function SlowList() {
  const rows = useLiveQuery(
    () =>
      new Promise<string>((resolve) => {
        answer = resolve;
      }),
    [],
    null,
  );
  return <p>{rows === null ? 'Slow list' : `Slow list: ${rows}`}</p>;
}

const routes: RouteObject[] = [
  {
    // The start page has a frame of its own: it shares no parts with a group's tabs.
    element: <Outlet />,
    children: [{ path: '/', element: <p>Start page</p> }],
  },
  {
    element: <Outlet />,
    children: [
      { path: '/expenses', element: <p>Expenses list</p> },
      { path: '/expenses/:id', element: <p>One expense</p> },
      { path: '/balances', element: <p>Balances</p> },
      { path: '/slow', element: <SlowList /> },
    ],
  },
];

function open(path: string, options: RouterOptions = {}) {
  const router = createMemoryRouter(routes, { ...options, initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}

afterEach(() => {
  Reflect.deleteProperty(document, 'startViewTransition');
  delete document.documentElement.dataset['nav'];
});

describe('moving between screens', () => {
  it('slides forward into a detail, back out of it, and across between tabs', async () => {
    const moves = fakeViewTransitions();
    const router = open('/expenses');

    await act(() => router.navigate('/expenses/e1'));
    await act(() => router.navigate(-1));
    await act(() => router.navigate('/balances'));

    await expect.poll(() => moves.length).toBe(3);
    expect(moves.map((m) => m.direction)).toEqual(['forward', 'back', 'across']);
    expect(screen.getByText('Balances')).toBeInTheDocument();
  });

  it('takes the new picture once the new screen has its data, so it never moves in empty', async () => {
    const moves = fakeViewTransitions();
    const router = open('/expenses');

    await act(() => router.navigate('/slow'));
    // The query answers a moment later, as IndexedDB does.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      answer('Rent, Gas');
    });

    await expect.poll(() => moves.length).toBe(1);
    expect(moves[0]?.drawn).toContain('Slow list: Rent, Gas');
  });

  it('does not move when the screen stays the same (only its search changes)', async () => {
    const moves = fakeViewTransitions();
    const router = open('/expenses');

    await act(() => router.navigate('/expenses?q=rent'));

    expect(router.state.location.search).toBe('?q=rent');
    expect(moves).toEqual([]);
  });

  it('fades the whole page between the start page and a group, in both directions', async () => {
    const moves = fakeViewTransitions();
    const router = open('/');

    await act(() => router.navigate('/balances'));
    await act(() => router.navigate(-1));

    await expect.poll(() => moves.length).toBe(2);
    expect(moves.map((m) => m.direction)).toEqual(['page', 'page']);
    expect(screen.getByText('Start page')).toBeInTheDocument();
  });

  it('keeps the old screen until the opened one is ready to draw, then moves to it whole', async () => {
    const moves = fakeViewTransitions();
    let ready = false;
    const router = open('/expenses', {
      ready: () =>
        new Promise((resolve) => {
          setTimeout(() => {
            ready = true;
            resolve();
          }, 20);
        }),
    });

    await act(() => router.navigate('/expenses/e1'));
    expect(screen.getByText('Expenses list')).toBeInTheDocument();

    await expect.poll(() => moves.length).toBe(1);
    expect(ready).toBe(true);
    expect(moves[0]?.drawn).toContain('One expense');
  });

  it('changes the screen without an error when the next move cuts the animation short', async () => {
    const moves = fakeViewTransitions({ skipped: true });
    const router = open('/expenses');

    await act(() => router.navigate('/expenses/e1'));

    await expect.poll(() => moves.length).toBe(1);
    expect(screen.getByText('One expense')).toBeInTheDocument();
  });

  it('clears the direction once the move has finished', async () => {
    const moves = fakeViewTransitions();
    const router = open('/expenses');

    await act(() => router.navigate('/expenses/e1'));

    await expect.poll(() => moves.length).toBe(1);
    await expect.poll(() => document.documentElement.dataset['nav']).toBeUndefined();
  });

  it('changes the screen at once, with no view transition, under reduced motion', async () => {
    const moves = fakeViewTransitions();
    const media = window.matchMedia;
    window.matchMedia = (query: string) => ({
      ...media(query),
      matches: query === '(prefers-reduced-motion: reduce)',
    });
    try {
      const router = open('/expenses');

      await act(() => router.navigate('/expenses/e1'));

      expect(screen.getByText('One expense')).toBeInTheDocument();
      expect(moves).toEqual([]);
    } finally {
      window.matchMedia = media;
    }
  });

  it('changes the screen at once in a browser without view transitions', async () => {
    const router = open('/expenses');

    await act(() => router.navigate('/balances'));

    expect(screen.getByText('Balances')).toBeInTheDocument();
    expect(document.documentElement.dataset['nav']).toBeUndefined();
  });

  it('marks a change in place (a filter, a period) as a swap', async () => {
    const moves = fakeViewTransitions();
    let shown = 'all';

    swapContent(() => {
      shown = 'mine';
    });

    await expect.poll(() => moves.length).toBe(1);
    expect(moves[0]?.direction).toBe('swap');
    expect(shown).toBe('mine');
  });

  it('marks a new pick on a wide window as a change of the side column only', async () => {
    const moves = fakeViewTransitions();
    let picked = 'first';

    swapSide(() => {
      picked = 'second';
    });

    await expect.poll(() => moves.length).toBe(1);
    expect(moves[0]?.direction).toBe('side');
    expect(picked).toBe('second');
  });

  it('changes in place at once where moves are off', () => {
    let shown = 'all';

    swapContent(() => {
      shown = 'mine';
    });

    expect(shown).toBe('mine');
  });

  it('fades the whole page from one theme to the other', async () => {
    const moves = fakeViewTransitions();
    const before = document.documentElement.dataset['theme'];

    toggleTheme();

    await expect.poll(() => moves.length).toBe(1);
    expect(moves[0]?.direction).toBe('theme');
    expect(document.documentElement.dataset['theme']).not.toBe(before);
  });
});

describe('the steps of a move on a wide window (leave, then move, then enter)', () => {
  const list = 'Groceries 42.10 Pizza night 18.00';
  const alone = { panel: false, left: 320, width: 640, text: list };
  const besidePanel = { panel: true, left: 160, width: 560, text: list };

  it('slides the page aside, with nothing to wait for, when a panel opens', () => {
    expect(stepsOf(alone, besidePanel)).toEqual({ stays: true, shift: true, adds: true });
  });

  it('slides the page back only after the closing panel has gone', () => {
    expect(stepsOf(besidePanel, alone)).toEqual({ stays: true, shift: true, adds: false });
  });

  it('keeps the page still when one panel replaces another of the same width', () => {
    expect(stepsOf(besidePanel, { ...besidePanel })).toEqual({
      stays: true,
      shift: false,
      adds: false,
    });
  });

  it('lets a page that shows something else go and come instead of moving', () => {
    const balances = { panel: false, left: 160, width: 560, text: 'Balances Ana owes 12.00' };
    expect(stepsOf(alone, balances)).toEqual({ stays: false, shift: false, adds: false });
  });

  it('has no page to move on a phone', () => {
    expect(stepsOf(null, null)).toEqual({ stays: false, shift: false, adds: false });
  });
});
