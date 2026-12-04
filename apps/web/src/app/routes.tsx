import type { RouteObject } from 'react-router-dom';
import { AppShell } from '../components/AppShell';
import { CrashScreen } from './ErrorBoundary';
import { RequireMember } from './guards';
import {
  Activity,
  AddExpense,
  CreateGroup,
  DeletedView,
  EditExpense,
  ExpenseDetail,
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
    errorElement: <CrashScreen />,
    children: [
      { path: '/', element: <Landing /> },
      { path: '/new', element: <CreateGroup /> },
      { path: '/g', element: <JoinLink /> },
      { path: '/who', element: <WhoAreYou /> },
    ],
  },
  {
    element: <AppShell withNav />,
    errorElement: <CrashScreen />,
    children: [
      {
        // Group screens need a known group and a chosen member.
        element: <RequireMember />,
        children: [
          { path: '/group', element: <GroupHome /> },
          { path: '/group/add', element: <AddExpense /> },
          { path: '/group/settle', element: <SettleUp /> },
          { path: '/expenses', element: <Expenses /> },
          { path: '/expenses/:expenseId', element: <ExpenseDetail /> },
          { path: '/expenses/:expenseId/edit', element: <EditExpense /> },
          { path: '/activity', element: <Activity /> },
          { path: '/activity/deleted/:entityId', element: <DeletedView /> },
          { path: '/summaries', element: <Summaries /> },
          { path: '/more', element: <More /> },
          { path: '/more/members', element: <Members /> },
          { path: '/more/settings', element: <Settings /> },
        ],
      },
    ],
  },
  {
    element: <AppShell withNav={false} />,
    errorElement: <CrashScreen />,
    children: [{ path: '*', element: <NotFound /> }],
  },
];
