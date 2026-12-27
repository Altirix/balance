import type { RouteObject } from './router';
import { Navigate } from './router';
import { AppShell } from './AppShell';
import { CrashScreen } from './ErrorBoundary';
import { SyncNotices } from './SyncNotices';
import { RequireMember } from './guards';
import { AddExpense, EditExpense, Expenses, GroupHome, MemberBalance } from '../screens';
import { NotFound } from '../screens/NotFound';
import { ASSIGN_ROUTE_PATTERN } from '../features/receipt-assign/constants';
import { ACTIVITY_CHANGE, PAYMENT_FROM_EXPENSES } from './panels';
import { lazyScreen } from './lazy';

/*
 * Rarely used screens load on first use. Each import() below becomes its own chunk, and
 * every chunk is in the service worker precache, so a screen never opened online still
 * opens offline. Only balances and the expense screens stay in the first load.
 */
const Landing = lazyScreen(() =>
  import('../screens/landing').then((m) => ({ default: m.Landing })),
);
const JoinLink = lazyScreen(() => import('../screens/join').then((m) => ({ default: m.JoinLink })));
const More = lazyScreen(() => import('../screens/More').then((m) => ({ default: m.More })));
const Account = lazyScreen(() =>
  import('../screens/account').then((m) => ({ default: m.Account })),
);
const Activity = lazyScreen(
  () => import('../screens/activity/Activity').then((m) => ({ default: m.Activity })),
  { prepare: () => import('../features/activity/load').then((m) => m.prepareActivity()) },
);
const Categories = lazyScreen(() =>
  import('../screens/categories').then((m) => ({ default: m.Categories })),
);
const CategoryPage = lazyScreen(() =>
  import('../screens/categories').then((m) => ({ default: m.CategoryPage })),
);
const CreateGroup = lazyScreen(() =>
  import('../screens/create-group').then((m) => ({ default: m.CreateGroup })),
);
const ActivityChange = lazyScreen(
  () => import('../screens/activity/ActivityChange').then((m) => ({ default: m.ActivityChange })),
  { prepare: () => import('../features/activity/load').then((m) => m.prepareActivity()) },
);
const DeletedView = lazyScreen(() =>
  import('../screens/activity/DeletedView').then((m) => ({ default: m.DeletedView })),
);
const GroupDeleted = lazyScreen(() =>
  import('../screens/settings/GroupDeleted').then((m) => ({ default: m.GroupDeleted })),
);
const ExpenseDetail = lazyScreen(() =>
  import('../screens/expenses/ExpenseDetail').then((m) => ({ default: m.ExpenseDetail })),
);
const BillCheck = lazyScreen(() =>
  import('../screens/expenses/BillCheck').then((m) => ({ default: m.BillCheck })),
);
const ExpensesPayment = lazyScreen(() =>
  import('../screens/balances').then((m) => ({ default: m.ExpensesPayment })),
);
const ExpenseRefund = lazyScreen(() =>
  import('../screens/expenses/ExpenseRefund').then((m) => ({ default: m.ExpenseRefund })),
);
const ItemNameEditor = lazyScreen(() =>
  import('../screens/item-names').then((m) => ({ default: m.ItemNameEditor })),
);
const ItemNames = lazyScreen(() =>
  import('../screens/item-names').then((m) => ({ default: m.ItemNames })),
);
const Members = lazyScreen(() =>
  import('../screens/members').then((m) => ({ default: m.Members })),
);
const Pay = lazyScreen(() => import('../screens/pay').then((m) => ({ default: m.Pay })));
const PresetEditor = lazyScreen(() =>
  import('../screens/presets').then((m) => ({ default: m.PresetEditor })),
);
const Presets = lazyScreen(() =>
  import('../screens/presets').then((m) => ({ default: m.Presets })),
);
const Recurring = lazyScreen(() =>
  import('../screens/recurring').then((m) => ({ default: m.Recurring })),
);
const RecurringEditor = lazyScreen(() =>
  import('../screens/recurring').then((m) => ({ default: m.RecurringEditor })),
);
const Summaries = lazyScreen(() =>
  import('../screens/summary').then((m) => ({ default: m.Summary })),
);
const Unlock = lazyScreen(() =>
  import('../screens/security/Unlock').then((m) => ({ default: m.Unlock })),
);
const Export = lazyScreen(() =>
  import('../screens/export/Export').then((m) => ({ default: m.Export })),
);
const JsonImport = lazyScreen(() =>
  import('../screens/import/JsonImport').then((m) => ({ default: m.JsonImport })),
);
const PrintView = lazyScreen(() =>
  import('../screens/export/PrintView').then((m) => ({ default: m.PrintView })),
);
const RestoreInto = lazyScreen(() =>
  import('../screens/import/RestoreInto').then((m) => ({ default: m.RestoreInto })),
);
const ReceiptAssign = lazyScreen(() =>
  import('../screens/receipt-assign').then((m) => ({ default: m.ReceiptAssign })),
);
const SettleUp = lazyScreen(() =>
  import('../screens/balances/SettleUp').then((m) => ({ default: m.SettleUp })),
);
const SplitwiseImport = lazyScreen(() =>
  import('../screens/import').then((m) => ({ default: m.SplitwiseImport })),
);
const SheetPage = lazyScreen(() =>
  import('../screens/settings/SheetPage').then((m) => ({ default: m.SheetPage })),
);
const OpenGroup = lazyScreen(() =>
  import('../screens/push/OpenGroup').then((m) => ({ default: m.OpenGroup })),
);
const WhoAreYou = lazyScreen(() =>
  import('../screens/who-are-you').then((m) => ({ default: m.WhoAreYou })),
);
const ScanReceipt = lazyScreen(() =>
  import('../screens/scan').then((m) => ({ default: m.ScanReceipt })),
);

/**
 * Route table. To add a screen: export it from src/screens, add a child route here.
 * Entry screens (no group yet) have no bottom nav. Group screens share the five tabs.
 */
export const routes: RouteObject[] = [
  {
    element: <AppShell withNav={false} notices={<SyncNotices />} />,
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
      // One account per person (D52). Needs no group: a pairing link opens it on a new device.
      { path: '/account', element: <Account /> },
      // A tapped notification: opens its group, then the screen it is about (D61).
      { path: '/open/:groupId', element: <OpenGroup /> },
    ],
  },
  {
    element: <AppShell withNav notices={<SyncNotices />} />,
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
          { path: '/group/member/:memberId', element: <MemberBalance /> },
          { path: ASSIGN_ROUTE_PATTERN, element: <ReceiptAssign /> },
          { path: '/expenses', element: <Expenses /> },
          { path: PAYMENT_FROM_EXPENSES, element: <ExpensesPayment /> },
          { path: '/expenses/:expenseId', element: <ExpenseDetail /> },
          { path: '/expenses/:expenseId/edit', element: <EditExpense /> },
          { path: '/expenses/:expenseId/refund', element: <ExpenseRefund /> },
          { path: '/expenses/:expenseId/bill', element: <BillCheck /> },
          { path: '/activity', element: <Activity /> },
          { path: '/activity/deleted/:entityId', element: <DeletedView /> },
          { path: ACTIVITY_CHANGE, element: <ActivityChange /> },
          { path: '/summaries', element: <Summaries /> },
          { path: '/more', element: <More /> },
          { path: '/more/members', element: <Members /> },
          { path: '/more/presets', element: <Presets /> },
          { path: '/more/categories', element: <Categories /> },
          { path: '/more/categories/:categoryId', element: <CategoryPage /> },
          { path: '/more/categories/:categoryId/edit', element: <CategoryPage /> },
          { path: '/more/presets/:presetId', element: <PresetEditor /> },
          { path: '/more/item-names', element: <ItemNames /> },
          { path: '/more/item-names/:nameId', element: <ItemNameEditor /> },
          { path: '/more/recurring', element: <Recurring /> },
          { path: '/more/recurring/:billId', element: <RecurringEditor /> },
          // Settings moved onto More: old links land there.
          { path: '/more/settings', element: <Navigate to="/more" replace /> },
          { path: '/more/export', element: <Export /> },
          { path: '/more/export/print', element: <PrintView /> },
          { path: '/more/restore', element: <RestoreInto /> },
          { path: '/more/import', element: <SplitwiseImport /> },
          // Your account from More: the same page as /account, opened beside the More list.
          { path: '/more/account', element: <Account /> },
          // More's sheets as pages, beside the More list on a wide window.
          { path: '/more/who', element: <WhoAreYou /> },
          { path: '/more/notifications', element: <SheetPage /> },
          { path: '/more/pin', element: <SheetPage /> },
          { path: '/more/link', element: <SheetPage /> },
          { path: '/more/leave', element: <SheetPage /> },
          { path: '/more/delete', element: <SheetPage /> },
        ],
      },
    ],
  },
  {
    element: <AppShell withNav={false} notices={<SyncNotices />} />,
    errorElement: <CrashScreen />,
    children: [{ path: '*', element: <NotFound /> }],
  },
];
