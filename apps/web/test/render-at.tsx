import { render } from '@testing-library/react';
import { App } from '../src/app/App';
import { createMemoryRouter, type RouteObject } from '../src/app/router';
import { routes } from '../src/app/routes';

/**
 * Opens the app at `path`, as a link with history `state` does when one is given. Returns the
 * router, with `unmount` to close the app before opening it again in the same test.
 */
export function renderAt(path: string, state?: unknown, appRoutes: RouteObject[] = routes) {
  const router = createMemoryRouter(appRoutes, {
    initialEntries: [state === undefined ? path : { pathname: path, state }],
  });
  const view = render(<App router={router} />);
  return Object.assign(router, { unmount: view.unmount });
}
