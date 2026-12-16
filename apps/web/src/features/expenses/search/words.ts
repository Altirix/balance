/**
 * The words the expense search reads as dates or amount limits, for one language. Every word is
 * lower case with no accents, as the search folds what is typed the same way. English only now:
 * another language adds a table of the same shape.
 */
export interface SearchWords {
  /** Month names, January first. A month is also found by the first 3 or more letters of its name. */
  months: readonly string[];
  /** The fewest letters of a month name that count as that month ("mar", "sept"). */
  monthPrefixMin: number;
  today: string;
  yesterday: string;
  /** "this week", "this month", "this year". */
  current: string;
  /** "last week", "last month", "last year": the one before the current one. */
  previous: string;
  week: string;
  month: string;
  year: string;
  /** Words before an amount that mean "more than": "over 50". */
  above: readonly string[];
  /** Words before an amount that mean "less than": "under 20". */
  below: readonly string[];
  /** Words between two dates that make a range: "1 dec to 7 dec". Both ends are included. */
  through: readonly string[];
  /** Words before a date that start an open range on that day: "since 3 dec". */
  since: readonly string[];
  /** Words before a date that start an open range the day after it: "after 3 dec". */
  after: readonly string[];
  /** Words before a date that end an open range on that day: "until 3 dec". */
  until: readonly string[];
  /** Words before a date that end an open range the day before it: "before 3 dec". */
  before: readonly string[];
  /** "between 1 dec and 7 dec": the word before the first date, and the one between the two. */
  between: string;
  and: string;
}

export const ENGLISH_SEARCH_WORDS: SearchWords = {
  months: [
    'january',
    'february',
    'march',
    'april',
    'may',
    'june',
    'july',
    'august',
    'september',
    'october',
    'november',
    'december',
  ],
  monthPrefixMin: 3,
  today: 'today',
  yesterday: 'yesterday',
  current: 'this',
  previous: 'last',
  week: 'week',
  month: 'month',
  year: 'year',
  above: ['over', 'above'],
  below: ['under', 'below'],
  through: ['to', 'until', 'till', '-'],
  since: ['since', 'from'],
  after: ['after'],
  until: ['until', 'till'],
  before: ['before'],
  between: 'between',
  and: 'and',
};

/**
 * Rules for how a typed word reads as an amount or a date. Dates are day first, as the app shows
 * them ("12/03" is 12 March). A week starts on Monday.
 */
export const SEARCH_RULES = {
  /** Years that a 4-digit number also reads as. */
  minYear: 1900,
  maxYear: 2099,
  /** Most decimals an amount may have. More is not an amount. */
  maxDecimals: 3,
  /** Most digits before the decimal mark. Longer numbers are text only. */
  maxWholeDigits: 12,
  /** Day of the week a week starts on: 1 is Monday (ISO). */
  weekStartsOn: 1,
  /** Currency signs that may stand before or after an amount. They do not limit the currency. */
  currencySigns: '£$€¥₹₩₪₺₽₫₴₦₱฿',
  /** The open ends of a date range such as "since 3 dec": before and after every expense. */
  firstDay: '0001-01-01',
  lastDay: '9999-12-31',
} as const;
