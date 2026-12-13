import { account } from './en.account';
import { activity } from './en.activity';
import { attachments } from './en.attachments';
import { balances } from './en.balances';
import { budget } from './en.budget';
import { categories } from './en.categories';
import { currency } from './en.currency';
import { groupDelete } from './en.delete';
import { demo } from './en.demo';
import { exportData } from './en.export';
import { expenses } from './en.expenses';
import { splitwise } from './en.import';
import { members } from './en.members';
import { pay } from './en.pay';
import { presets } from './en.presets';
import { rates } from './en.rates';
import { receipt } from './en.receipt';
import { pictures } from './en.receipt-pictures';
import { member } from './en.member';
import { recurring } from './en.recurring';
import { refunds } from './en.refunds';
import { scan } from './en.scan';
import { security } from './en.security';
import { sheets } from './en.sheets';
import { summary } from './en.summary';
import { syncNotices } from './en.sync';

/**
 * All UI strings live here. Components import `en` and never inline text.
 * To add a language, make a module with the same shape and select it in `i18n/index.ts`.
 */
export const en = {
  account,
  activity,
  attachments,
  balances,
  budget,
  categories,
  currency,
  demo,
  exportData,
  expenses,
  groupDelete,
  members,
  pay,
  pictures,
  presets,
  rates,
  receipt,
  recurring,
  member,
  refunds,
  scan,
  security,
  sheets,
  splitwise,
  summary,
  syncNotices,
  app: {
    name: 'Balance',
    skipToContent: 'Skip to content',
    linkTapToCopy: 'Tap the link to copy it.',
  },
  nav: {
    label: 'Main',
    balances: 'Balances',
    expenses: 'Expenses',
    activity: 'Activity',
    summaries: 'Summaries',
    more: 'More',
  },
  crash: { message: 'Something went wrong.', reload: 'Reload' },
  lazy: {
    loading: 'Loading',
    failed: 'This screen could not be loaded. Check your connection and try again.',
    retry: 'Try again',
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
    /** Why the last sync failed, shown under "Cannot sync. Retry" when the engine knows. */
    reason: {
      network: 'No connection to the server.',
      server: 'The server had a problem.',
      response: 'The server sent an answer this app could not read.',
      gap: 'Some changes are missing here.',
      mismatch: 'This device and the server disagree.',
      quota: 'The group has reached its storage limit.',
      instance_full: 'The server is full.',
      link: 'The group link is no longer valid.',
      pin: 'The group PIN is needed.',
      account: 'Sign in to your account to send changes.',
    },
  },
  update: {
    ready: 'A new version is ready.',
    apply: 'Update now',
    later: 'Later',
  },
  screens: {
    landing: {
      title: 'Split bills with friends',
      valueStatement: 'Scan a receipt, split the bill, and settle the tab.',
      points: ['No sign up', 'No email', 'No ads', 'No tracking', 'Works offline'],
      create: 'Create group',
      openGroup: (group: string) => `Open ${group}`,
      openLinkHint: 'Have a group link? Open it in this browser.',
      creationClosed:
        'New groups are created by the person who runs this server. Ask them for a link.',
    },
    createGroup: {
      title: 'Create group',
      groupName: 'Group name',
      groupNameHint: 'For example: Flat 12',
      baseCurrency: 'Base currency',
      baseCurrencyHint: 'Balances show in this currency. You cannot change it later.',
      currencyCommon: 'Common currencies',
      currencyAll: 'All currencies',
      timeZone: 'Time zone',
      timeZoneHint: 'The group uses one calendar. The default is the zone of this device.',
      yourName: 'Your name',
      otherMembers: 'Other members (optional)',
      otherMembersHint: 'Press Enter to add another name. You can add members later.',
      otherMemberLabel: (n: number) => `Member ${n}`,
      addMember: 'Add another member',
      submit: 'Create group',
      submitting: 'Creating group',
      errorName: 'Enter a group name.',
      errorNameLong: (max: number) => `Use ${max} characters or fewer for the group name.`,
      errorNameChars: 'The group name has a hidden or special character. Remove it and try again.',
      errorYourName: 'Enter your name.',
      errorYourNameLong: (max: number) => `Use ${max} characters or fewer for your name.`,
      errorYourNameChars: 'Your name has a hidden or special character. Remove it and try again.',
      errorMemberName: (max: number) =>
        `A member name is empty or too long. Use 1 to ${max} characters.`,
      errorMemberChars: 'A member name has a hidden or special character. Remove it and try again.',
      errorFailed: 'The group was not created. Check your signal and try again.',
      creationClosed:
        'New groups are created by the person who runs this server. Ask them for a link.',
      creationClosedBack: 'Back to start',
      shareTitle: 'Group created',
      shareIntro: 'Share this link with your group. Anyone with the link can open the group.',
      shareWarning: 'Keep the link private. It is the key to your group.',
      shareLinkLabel: 'Group link',
      shareCopy: 'Copy group link',
      shareCopied: 'Link copied.',
      shareCopyFailed: 'Could not copy. Select the link and copy it by hand.',
      shareNative: 'Share link',
      shareMessage: (group: string) => `Join ${group} on Balance`,
      shareContinue: 'Continue to group',
    },
    join: {
      loadingTitle: 'Open a group',
      loading: 'Opening the group',
      invalidTitle: 'This link does not work',
      invalidBody: 'The link is wrong or no longer active. Ask a member to send the link again.',
      unreachableTitle: 'Cannot open the group',
      unreachableBody:
        'There is no signal, or the server is busy. Check your signal and try again.',
      retry: 'Try again',
      home: 'Go to start',
    },
    whoAreYou: {
      title: 'Who are you?',
      opened: (group: string) => `You opened the group ${group}`,
      hint: 'Tap your name. This device remembers it.',
      memberSince: (date: string) => `Member since ${date}`,
      lockedHint: 'Linked to an account. Sign in to use it.',
      memberLocked: (name: string) => `${name}, linked to an account`,
      memberLabel: (name: string, date: string) => `${name}, member since ${date}`,
      listLabel: 'Members',
      filterLabel: 'Find your name',
      filterPlaceholder: 'Type a name',
      filterNone: 'No member has this name.',
      notListed: 'I am not listed. Add me',
      nameLabel: 'Your name',
      nameHint: 'Your join date is today.',
      add: 'Add me',
      cancel: 'Cancel',
      errorName: (max: number) => `Enter your name. Use 1 to ${max} characters.`,
      errorNameChars: 'Your name has a hidden or special character. Remove it and try again.',
      errorFailed: 'Could not save your choice on this device. Try again.',
      onlyDevice: 'Only this device stores your choice.',
      changeInSettings: 'You can change it in Settings.',
    },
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
      groupHeading: 'Group',
      dataHeading: 'Data',
      settingsHeading: 'Settings',
      exportImport: 'Export and import',
      importOther: 'Import from another app',
    },
    members: { title: 'Members' },
    settings: {
      title: 'Settings and privacy',
      thisDevice: 'This device',
      youAre: (member: string, group: string) => `You are ${member} in ${group}.`,
      unknownMember: 'Your member was not found in this group.',
      change: 'Change',
      changeHint: 'Only this device stores the choice.',
    },
    notFound: { title: 'Page not found', body: 'This page does not exist.', home: 'Go to start' },
    placeholder: 'This screen is not built yet.',
  },
} as const;

export type Strings = typeof en;
