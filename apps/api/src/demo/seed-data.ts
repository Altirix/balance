/**
 * The sample data of the public demo group (D36), as plain data. `seed.ts` turns it into events
 * with the same schema and core builders that the app uses, and the server checks them like any
 * push, so a change here that breaks a rule fails the demo tests, never a visitor.
 *
 * Names are made up and obviously fictional. Dates are days before the reset, so the group always
 * looks recent. Amounts are minor units of the expense currency. `category` is the ID of a default
 * category or the `key` of a custom category below.
 */

/** The members of the demo group. The first one creates the group. */
export const DEMO_MEMBERS = ['Zephyr', 'Marigold', 'Quill', 'Bramble'] as const;

/** A member name of the demo group. */
export type DemoMember = (typeof DEMO_MEMBERS)[number];

/** One expense split equally between some members. */
export interface DemoEqualExpense {
  readonly kind: 'equal';
  readonly title: string;
  readonly daysAgo: number;
  readonly category: string;
  readonly amount: number;
  /** Absent: the group currency. */
  readonly currency?: string;
  /** Group currency units for one unit of `currency`, a manual rate. Needed with `currency`. */
  readonly rate?: string;
  readonly paidBy: DemoMember;
  /** Absent: every member. */
  readonly among?: readonly DemoMember[];
}

/** One receipt split by items, with a service charge shared in proportion to the items. */
export interface DemoItemExpense {
  readonly kind: 'item';
  readonly title: string;
  readonly daysAgo: number;
  readonly category: string;
  readonly paidBy: DemoMember;
  readonly lines: readonly {
    readonly name: string;
    readonly price: number;
    /** Absent: every member. */
    readonly for?: readonly DemoMember[];
  }[];
  readonly service: number;
}

/** One payment between two members, in the group currency. */
export interface DemoSettlement {
  readonly from: DemoMember;
  readonly to: DemoMember;
  readonly amount: number;
  readonly daysAgo: number;
}

/** Labels of the receipt rows that the app takes from its strings. */
export const DEMO_RECEIPT_LABELS = {
  unnamedItem: 'Item',
  discount: 'Discount',
  tax: 'Tax',
  service: 'Service charge',
  tip: 'Tip',
} as const;

/** The demo group. */
export const DEMO_SEED = {
  group: {
    name: 'Demo: a weekend in Lisbon',
    currency: 'EUR',
    timeZone: 'Europe/Lisbon',
  },
  members: DEMO_MEMBERS,
  /** Days before the reset on which every member joined: before the first expense. */
  joinedDaysAgo: 7,
  categories: [{ key: 'day-trips', name: 'Day trips', icon: '🏰' }],
  expenses: [
    {
      kind: 'equal',
      title: 'Apartment, three nights',
      daysAgo: 6,
      category: 'accommodation',
      amount: 48_000,
      paidBy: 'Zephyr',
    },
    {
      kind: 'equal',
      title: 'Airport parking at home',
      daysAgo: 6,
      category: 'transport',
      amount: 3_600,
      currency: 'GBP',
      rate: '1.18',
      paidBy: 'Marigold',
    },
    {
      kind: 'equal',
      title: 'Breakfast shopping',
      daysAgo: 5,
      category: 'food',
      amount: 3_685,
      paidBy: 'Bramble',
      among: ['Zephyr', 'Marigold', 'Bramble'],
    },
    {
      kind: 'equal',
      title: 'Sintra palace tickets',
      daysAgo: 4,
      category: 'day-trips',
      amount: 8_800,
      paidBy: 'Quill',
    },
    {
      kind: 'item',
      title: 'Dinner at the harbour',
      daysAgo: 3,
      category: 'eating-out',
      paidBy: 'Quill',
      lines: [
        { name: 'Grilled sardines', price: 1_450, for: ['Zephyr'] },
        { name: 'Bacalhau', price: 1_680, for: ['Marigold'] },
        { name: 'Steak', price: 2_200, for: ['Quill'] },
        { name: 'Vegetable plate', price: 1_390, for: ['Bramble'] },
        { name: 'Bottle of vinho verde', price: 2_400 },
      ],
      service: 912,
    },
    {
      kind: 'equal',
      title: 'Tram day passes',
      daysAgo: 2,
      category: 'transport',
      amount: 2_560,
      paidBy: 'Marigold',
    },
  ] satisfies readonly (DemoEqualExpense | DemoItemExpense)[],
  settlements: [
    { from: 'Bramble', to: 'Zephyr', amount: 5_000, daysAgo: 1 },
  ] satisfies readonly DemoSettlement[],
} as const;
