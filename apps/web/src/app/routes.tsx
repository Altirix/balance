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
  GroupDeleted,
  ExpenseDetail,
  Expenses,
  GroupHome,
  JoinLink,
  Landing,
  Members,
  More,
  NotFound,
  Pay,
  PresetEditor,
  Presets,
  Recurring,
  RecurringEditor,
  Settings,
  SettleUp,
  Summaries,
  Unlock,
  WhoAreYou,
} from '../screens';
import { Export, JsonImport, PrintView } from '../screens/export';
import { ReceiptAssign } from '../screens/receipt-assign';
import { SplitwiseImport } from '../screens/import';
import { ScanReceipt } from '../screens/scan';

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
      // Enter the group PIN again after a PIN change (D03).
      { path: '/unlock', element: <Unlock /> },
      // The group was deleted (D27, O3). Its data is already gone from this device.
      { path: '/deleted', element: <GroupDeleted /> },
      // Restore a group from a JSON export. It makes a new group, so it needs no group (F13).
      { path: '/import', element: <JsonImport /> },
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
          { path: '/group/scan', element: <ScanReceipt /> },
          { path: '/group/settle', element: <SettleUp /> },
          { path: '/group/pay', element: <Pay /> },
          { path: '/group/expenses/:expenseId/assign', element: <ReceiptAssign /> },
          { path: '/expenses', element: <Expenses /> },
          { path: '/expenses/:expenseId', element: <ExpenseDetail /> },
          { path: '/expenses/:expenseId/edit', element: <EditExpense /> },
          { path: '/activity', element: <Activity /> },
          { path: '/activity/deleted/:entityId', element: <DeletedView /> },
          { path: '/summaries', element: <Summaries /> },
          { path: '/more', element: <More /> },
          { path: '/more/members', element: <Members /> },
          { path: '/more/presets', element: <Presets /> },
          { path: '/more/presets/:presetId', element: <PresetEditor /> },
          { path: '/more/recurring', element: <Recurring /> },
          { path: '/more/recurring/:billId', element: <RecurringEditor /> },
          { path: '/more/settings', element: <Settings /> },
          { path: '/more/export', element: <Export /> },
          { path: '/more/export/print', element: <PrintView /> },
          { path: '/more/import', element: <SplitwiseImport /> },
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
