import { act, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RouteObject } from '../src/app/router';
import { routes } from '../src/app/routes';
import { en } from '../src/i18n/en';
import { resetAll } from './helpers';
import { renderAt } from './render-at';
import { world } from './world';

/**
 * Anyone can send a link, so every address opens to a page whatever its IDs and its search say.
 * The table of routes gives the addresses: a new screen is covered with nothing to add.
 */

beforeEach(resetAll);
afterEach(resetAll);

const pathsOf = (list: readonly RouteObject[]): string[] =>
  list.flatMap((route) => [
    ...(route.path === undefined ? [] : [route.path]),
    ...pathsOf(route.children ?? []),
  ]);

const HOSTILE = ['%', '__proto__', 'constructor', '<b>x</b>', '0', 'a'.repeat(3000)];

/** Names that screens read from the search, each with the same value, and a part that is broken. */
const searchOf = (value: string): string =>
  `?${['from', 'to', 'amount', 'q', 'id', 'category', 'period', 'view', 'photo', 'date']
    .map((name) => `${name}=${encodeURIComponent(value)}`)
    .join('&')}&%=%`;

/** What a page shows once its data is read: `crash` for the crash screen, `blank` for nothing. */
async function shownAt(address: string): Promise<'page' | 'crash' | 'blank'> {
  const view = renderAt(address);
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  const crashed = screen.queryByText(en.crash.message) !== null;
  const text = document.body.textContent;
  view.unmount();
  if (crashed) return 'crash';
  return text === '' ? 'blank' : 'page';
}

describe('every address opens to a page', () => {
  it.each(pathsOf(routes))('%s', async (path) => {
    await world().save();
    const broken: string[] = [];
    for (const value of HOSTILE) {
      const address = path.replace(/:\w+/g, () => encodeURIComponent(value));
      for (const search of ['', searchOf(value)]) {
        const shown = await shownAt(address + search);
        if (shown !== 'page') broken.push(`${shown}: ${(address + search).slice(0, 80)}`);
      }
    }
    expect(broken).toEqual([]);
  });
});
