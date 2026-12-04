/**
 * All UI strings live here. Components import `en` and never inline text.
 * To add a language, make a module with the same shape and select it in `i18n/index.ts`.
 */
export const en = {
  app: { name: 'Balance', skipToContent: 'Skip to content' },
  nav: {
    label: 'Main',
    balances: 'Balances',
    expenses: 'Expenses',
    activity: 'Activity',
    summaries: 'Summaries',
    more: 'More',
  },
  header: { back: 'Back', menu: 'Menu' },
  sync: {
    label: 'Sync status',
    synced: 'Synced',
    offline: 'Offline',
    syncing: 'Syncing',
    pending: (n: number) => `${n} waiting`,
    error: 'Cannot sync. Retry',
    errorHint: 'Tap to retry. Your data stays safe on this device.',
    offlineHint: 'Keep working. All changes save on this device.',
  },
  update: {
    ready: 'A new version is ready.',
    apply: 'Update now',
    later: 'Later',
    offlineReady: 'Balance works offline.',
    dismiss: 'Dismiss',
  },
  screens: {
    landing: {
      title: 'Balance',
      tagline: 'Split bills with friends. Works offline. No accounts.',
      create: 'Create group',
      openLinkHint: 'Have a group link? Open it in this browser to join.',
    },
    createGroup: { title: 'Create group' },
    whoAreYou: { title: 'Who are you?' },
    groupHome: { title: 'Balances' },
    addExpense: { title: 'Add expense' },
    settleUp: { title: 'Settle up' },
    expenses: { title: 'Expenses' },
    activity: { title: 'Activity' },
    summaries: { title: 'Summaries' },
    more: {
      title: 'More',
      members: 'Members',
      settings: 'Settings and privacy',
    },
    members: { title: 'Members' },
    settings: { title: 'Settings and privacy' },
    notFound: { title: 'Page not found', body: 'This page does not exist.', home: 'Go to start' },
    placeholder: 'This screen is not built yet.',
  },
} as const;

export type Strings = typeof en;
