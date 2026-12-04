import type { RouteObject } from 'react-router-dom';
import { AppShell } from '../components/AppShell';
import {
  Activity,
  AddExpense,
  CreateGroup,
  Expenses,
  GroupHome,
  JoinLink,
  Landing,
  Members,
  More,
  NotFound,
  Settings,
  SettleUp,
  Summaries,
  WhoAreYou,
} from '../screens';

/**
 * Route table. To add a screen: export it from src/screens, add a child route here.
 * Entry screens (no group yet) have no bottom nav. Group screens share the five tabs.
 */
export const routes: RouteObject[] = [
  {
    element: <AppShell withNav={false} />,
    children: [
      { path: '/', element: <Landing /> },
      { path: '/new', element: <CreateGroup /> },
      { path: '/g', element: <JoinLink /> },
      { path: '/who', element: <WhoAreYou /> },
    ],
  },
  {
    element: <AppShell withNav />,
    children: [
      { path: '/group', element: <GroupHome /> },
      { path: '/group/add', element: <AddExpense /> },
      { path: '/group/settle', element: <SettleUp /> },
      { path: '/expenses', element: <Expenses /> },
      { path: '/activity', element: <Activity /> },
      { path: '/summaries', element: <Summaries /> },
      { path: '/more', element: <More /> },
      { path: '/more/members', element: <Members /> },
      { path: '/more/settings', element: <Settings /> },
    ],
  },
  {
    element: <AppShell withNav={false} />,
    children: [{ path: '*', element: <NotFound /> }],
  },
];
