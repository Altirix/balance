import { describe, expect, it } from 'vitest';
import {
  appRoutes,
  designMapProblems,
  loadDesignMap,
  matcher,
  type DesignMap,
} from '../src/design-review/map.js';

const screen = (route: string, extra: object = {}) => ({
  id: route,
  route,
  boards: { light: 'Board' },
  ...extra,
});

describe('design map', () => {
  it('pairs every route of the app with a board or a listed gap', () => {
    expect(designMapProblems(loadDesignMap(), appRoutes())).toEqual([]);
  });

  it('reads literal paths and route constants from the router', () => {
    const routes = appRoutes(`[{ path: '/a' }, { path: ASSIGN_ROUTE_PATTERN }, { path: '*' }]`);
    expect(routes).toEqual(['/a', '/expenses/:expenseId/assign', '*']);
  });

  it('leaves out a route that only redirects, since it shows no screen', () => {
    const routes = appRoutes(
      `[{ path: '/a' }, { path: '/old', element: <Navigate to="/a" replace /> }]`,
    );
    expect(routes).toEqual(['/a']);
  });

  it('fails a route with neither a board nor a gap, and asks for the board first', () => {
    const map: DesignMap = { screens: [screen('/a')], gaps: [] };
    expect(designMapProblems(map, ['/a', '/b'], () => true)).toEqual([
      '/b has no design board. Add the board to the design canvas first, then pair it in docs/design/screens.json',
    ]);
  });

  it('fails stale entries, doubles, empty asks, missing images and bad elements', () => {
    const map: DesignMap = {
      screens: [screen('/a', { elements: [{ role: 'link', text: 'x' }] }), screen('/a')],
      gaps: [
        { route: '/a', ask: 'A board' },
        { route: '/gone', ask: ' ' },
      ],
    };
    expect(designMapProblems(map, ['/a'], () => false)).toEqual([
      '/a has a board and is still listed as a gap',
      '/gone: a gap must say which board it needs',
      '/gone is in docs/design/screens.json but not in the app',
      '/a: no picture of board Board in docs/design/boards',
      '/a: an element needs a role or a text, not both ({"role":"link","text":"x"})',
      'screen id /a is used twice',
      '/a: no picture of board Board in docs/design/boards',
    ]);
  });

  it('reads "/source/flags" as a regular expression', () => {
    expect(matcher('/^Hi, /i')).toEqual(/^Hi, /i);
    expect(matcher('Settle up')).toBe('Settle up');
  });
});
