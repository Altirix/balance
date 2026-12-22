import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import {
  createMemoryRouter,
  Link,
  matchPath,
  NavLink,
  Outlet,
  RouterProvider,
  useLocation,
  useNavigationType,
  useParams,
  type RouteObject,
} from '../src/app/router';

function Here() {
  const { pathname, search, state } = useLocation();
  return (
    <p data-testid="here">
      {pathname + search} {useNavigationType()} {state === null ? '-' : JSON.stringify(state)}
    </p>
  );
}

function Item() {
  return <p>item {useParams<'id'>().id}</p>;
}

function Boom(): never {
  throw new Error('boom');
}

const routes: RouteObject[] = [
  {
    element: (
      <>
        <NavLink to="/list">List</NavLink>
        <Here />
        <Outlet />
      </>
    ),
    errorElement: <p>crashed</p>,
    children: [
      { path: '/', element: <Link to="/list?q=1">to list</Link> },
      { path: '/list', element: <Link to="/list/a%20b">first</Link> },
      { path: '/list/:id', element: <Item /> },
      { path: '/boom', element: <Boom /> },
    ],
  },
  { path: '*', element: <p>not found</p> },
];

describe('router', () => {
  it('matches static parts without case, and reads params', () => {
    expect(matchPath('/expenses/:id/edit', '/Expenses/x%2Fy/edit/')).toEqual({
      params: { id: 'x/y' },
    });
    expect(matchPath('/expenses/:id', '/expenses')).toBeNull();
    expect(matchPath('*', '/any/thing')).toEqual({ params: {} });
  });

  it('follows links, marks the open tab, and goes back', async () => {
    const router = createMemoryRouter(routes);
    render(<RouterProvider router={router} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('link', { name: 'to list' }));
    expect(screen.getByTestId('here')).toHaveTextContent('/list?q=1 PUSH -');
    expect(screen.getByRole('link', { name: 'List' })).toHaveAttribute('aria-current', 'page');
    await user.click(screen.getByRole('link', { name: 'first' }));
    expect(screen.getByText('item a b')).toBeVisible();
    // The tab stays marked on a page below it.
    expect(screen.getByRole('link', { name: 'List' })).toHaveClass('active');
    await act(() => router.navigate(-1));
    expect(router.state).toMatchObject({
      historyAction: 'POP',
      location: { pathname: '/list', search: '?q=1' },
    });
  });

  it('replaces the entry for a link to the open page, and keeps navigation state', async () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/list'] });
    render(<RouterProvider router={router} />);
    await userEvent.setup().click(screen.getByRole('link', { name: 'List' }));
    expect(router.state.historyAction).toBe('REPLACE');
    await act(() => router.navigate('/list/x', { state: { from: '/list' } }));
    expect(screen.getByTestId('here')).toHaveTextContent('/list/x PUSH {"from":"/list"}');
  });

  it('shows the error element of a route that throws, until the next navigation', async () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/boom'] });
    const quiet = console.error;
    console.error = () => undefined;
    try {
      render(<RouterProvider router={router} />);
    } finally {
      console.error = quiet;
    }
    expect(screen.getByText('crashed')).toBeVisible();
    await act(() => router.navigate('/list'));
    expect(screen.getByRole('link', { name: 'first' })).toBeVisible();
    await act(() => router.navigate('/nowhere'));
    expect(screen.getByText('not found')).toBeVisible();
  });
});
