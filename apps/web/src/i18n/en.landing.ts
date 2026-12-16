/**
 * Strings of the start screen (boards Landing, LandingReturning, LandingDesktop,
 * LandingDesktopReturning). Merged into `en` as `screens.landing`.
 */
export const landing = {
  title: 'Split bills with ',
  titleEm: 'friends',
  /** The whole h1 as one string, for tests and the document title. */
  titleText: 'Split bills with friends',
  valueStatement: 'Scan a receipt, split the bill, and settle the tab.',
  /** Desktop eyebrow above the title. */
  eyebrow: 'OPEN SOURCE · SELF HOSTED',
  points: [
    'Scan a receipt, split it by item',
    'Any currency, rates filled in',
    'Recurring bills add themselves',
    'Settle up in the fewest transfers',
    'Add expenses offline, sync later',
    'Free, no ads',
  ],
  pointsLabel: 'What it does',
  create: 'Create group',
  openLinkHint: 'Have a group link? Open it in this browser.',
  closedTitle: 'Groups are made by invite here',
  creationClosed: 'New groups are created by the person who runs this server. Ask them for a link.',
  switchTheme: 'Switch theme',
  // Desktop: how it works, beside the title.
  howTitle: 'How it works',
  steps: [
    { title: 'Create a group', body: 'Name it and pick a currency.' },
    { title: 'Share the link', body: 'Friends open it in their browser and pick their name.' },
    {
      title: 'Lock your name',
      body: 'Optional: add a passkey so only you can change your name and payment details.',
      needsAccounts: true,
    },
    {
      title: 'Add and settle',
      body: 'Log expenses or scan receipts, then pay back in as few transfers as possible.',
    },
  ],
  // Desktop: a drawn example group above "Try the demo". Illustration, not data.
  exampleLabel: 'Example group',
  exampleName: 'Lisbon trip',
  exampleTag: 'example',
  example: [
    { name: 'Tiago', amount: 31452 },
    { name: 'Ines', amount: 18801 },
    { name: 'Marta', amount: -23875 },
  ],
  exampleCurrency: 'EUR',
  exampleFoot: 'Fewest transfers · 3',
  // Returning: the groups on this device.
  yourGroups: (n: number) => `YOUR GROUPS · ${n}`,
  welcomeBack: 'Welcome back',
  groupsLabel: 'Your groups',
  people: (n: number) => (n === 1 ? '1 person' : `${n} people`),
  rowMeta: (people: string, when: string) => `${people} · ${when}`,
  today: 'today',
  weeksAgo: (n: number) => (n === 1 ? '1 week ago' : `${n} weeks ago`),
  youOwe: 'You owe',
  youAreOwed: 'You are owed',
  settled: 'Settled',
  whoAreYou: 'Who are you?',
} as const;
