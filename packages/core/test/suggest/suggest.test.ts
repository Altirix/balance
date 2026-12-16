import { categoryById, SEED_CATEGORIES, type SeedCategoryId } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  CATEGORY_KEYWORDS,
  categoryHistory,
  descriptionKey,
  descriptionWords,
  historySuggestion,
  keywordSuggestion,
  MIN_PREFIX_LENGTH,
  parseKeyword,
  suggestCategory,
  SUGGEST_HISTORY_WINDOW,
  type CategoryRecord,
  type ExpenseRecord,
  type ProjectionState,
} from '../../src/index';

const id = (seed: SeedCategoryId) => categoryById(seed).entityId;
const FOOD = id('food');
const HOUSEHOLD = id('household');
const OTHER = id('other');
const PETS = '00000003-0000-7000-8000-0000000000a1';
const VET = '00000003-0000-7000-8000-0000000000a2';
const GONE = '00000003-0000-7000-8000-0000000000a3';

let counter = 0;

/** A stored expense with only the fields the suggestion reads. */
function expense(
  title: string,
  categoryId: string,
  date: string,
  options: { deleted?: boolean; id?: string } = {},
): ExpenseRecord {
  counter += 1;
  const expenseId =
    options.id ?? `00000009-0000-7000-8000-${counter.toString(16).padStart(12, '0')}`;
  return {
    id: expenseId,
    deleted: options.deleted ?? false,
    data: { title, category_id: categoryId, expense_date: date },
  } as unknown as ExpenseRecord;
}

function category(
  categoryId: string,
  name: string,
  options: { parent?: string; archived?: boolean } = {},
): CategoryRecord {
  return {
    id: categoryId,
    archived: options.archived ?? false,
    data: {
      name,
      icon: '🏷️',
      ...(options.parent === undefined ? {} : { parent_id: options.parent }),
    },
  } as unknown as CategoryRecord;
}

function stateOf(
  expenses: ExpenseRecord[],
  categories: CategoryRecord[] = [],
): Pick<ProjectionState, 'expenses' | 'categories'> {
  return {
    expenses: Object.fromEntries(expenses.map((e) => [e.id, e])),
    categories: Object.fromEntries(categories.map((c) => [c.id, c])),
  };
}

describe('descriptionWords', () => {
  it('drops accents, case and punctuation, keeps digits', () => {
    expect(descriptionWords('  Café, CRÈME-brûlée!! O2 ')).toEqual([
      'cafe',
      'creme',
      'brulee',
      'o2',
    ]);
  });

  it('reads & as "and" and drops apostrophes', () => {
    expect(descriptionWords("B&Q, Sainsbury's, McDonald’s")).toEqual([
      'b',
      'and',
      'q',
      'sainsburys',
      'mcdonalds',
    ]);
  });

  it('gives no words for empty or symbol-only text', () => {
    expect(descriptionWords('')).toEqual([]);
    expect(descriptionWords('   -- !! ££ 🙂 ')).toEqual([]);
  });
});

describe('descriptionKey', () => {
  it('ignores order, small words, digits, dates, months and a plural s', () => {
    const key = descriptionKey('Tesco shop');
    expect(key).toBe('shop tesco');
    expect(descriptionKey('Shop at TESCO 12/03/2026')).toBe(key);
    expect(descriptionKey('tesco shops, March')).toBe(key);
    expect(descriptionKey('Tesco shop 2nd')).toBe(key);
  });

  it('keeps short words and words ending in ss', () => {
    expect(descriptionKey('gas')).toBe('gas');
    expect(descriptionKey('Glass')).toBe('glass');
  });

  it('is empty when nothing is left', () => {
    expect(descriptionKey('')).toBe('');
    expect(descriptionKey('12/03 of the')).toBe('');
    expect(descriptionKey('May 2026')).toBe('');
  });
});

describe('history rule', () => {
  it('suggests the category of an earlier expense with the same words, custom ones too', () => {
    const history = categoryHistory(
      stateOf(
        [expense('Vet visit', VET, '2026-01-01')],
        [category(PETS, 'Pets'), category(VET, 'Vet', { parent: PETS })],
      ),
    );
    expect(historySuggestion(history, 'vet visits')).toBe(VET);
    expect(suggestCategory(history, 'Visit to the vet')).toEqual({
      categoryId: VET,
      source: 'history',
    });
  });

  it('takes the category most of the latest expenses used', () => {
    const history = categoryHistory(
      stateOf([
        expense('Tesco', FOOD, '2026-01-01'),
        expense('Tesco', FOOD, '2026-01-02'),
        expense('Tesco', HOUSEHOLD, '2026-01-03'),
      ]),
    );
    expect(historySuggestion(history, 'Tesco')).toBe(FOOD);
  });

  it('breaks a tie with the latest expense', () => {
    const history = categoryHistory(
      stateOf([expense('Tesco', HOUSEHOLD, '2026-02-01'), expense('Tesco', FOOD, '2026-01-01')]),
    );
    expect(historySuggestion(history, 'Tesco')).toBe(HOUSEHOLD);
  });

  it('on the same date, the later ID is the latest', () => {
    const history = categoryHistory(
      stateOf([
        expense('Tesco', FOOD, '2026-01-01', { id: '00000009-0000-7000-8000-000000000f02' }),
        expense('Tesco', HOUSEHOLD, '2026-01-01', { id: '00000009-0000-7000-8000-000000000f01' }),
      ]),
    );
    expect(historySuggestion(history, 'Tesco')).toBe(FOOD);
  });

  it(`looks only at the latest ${SUGGEST_HISTORY_WINDOW} expenses, so a new habit wins`, () => {
    const old = Array.from({ length: 6 }, (_, i) => expense('Market', FOOD, `2025-0${i + 1}-01`));
    const recent = Array.from({ length: 3 }, (_, i) =>
      expense('Market', HOUSEHOLD, `2026-0${i + 1}-01`),
    );
    const history = categoryHistory(stateOf([...old, ...recent]));
    // Latest five: three Household, two Food.
    expect(historySuggestion(history, 'Market')).toBe(HOUSEHOLD);
  });

  it('skips deleted expenses, Other, archived and unknown categories', () => {
    const history = categoryHistory(
      stateOf(
        [
          expense('Bins', FOOD, '2026-01-01', { deleted: true }),
          expense('Bins', OTHER, '2026-01-02'),
          expense('Bins', PETS, '2026-01-03'),
          expense('Bins', VET, '2026-01-04'),
          expense('Bins', GONE, '2026-01-05'),
        ],
        [category(PETS, 'Pets', { archived: true }), category(VET, 'Vet', { parent: PETS })],
      ),
    );
    expect(historySuggestion(history, 'Bins')).toBeNull();
  });

  it('a live custom sub-category of a live custom parent counts', () => {
    const history = categoryHistory(
      stateOf(
        [expense('Bins', VET, '2026-01-04')],
        [category(PETS, 'Pets'), category(VET, 'Vet', { parent: PETS })],
      ),
    );
    expect(historySuggestion(history, 'Bins')).toBe(VET);
  });

  it('history beats the built-in words', () => {
    const history = categoryHistory(stateOf([expense('Tesco', HOUSEHOLD, '2026-01-01')]));
    expect(suggestCategory(history, 'Tesco')).toEqual({ categoryId: HOUSEHOLD, source: 'history' });
  });

  it('falls back to the built-in words when the history has only Other', () => {
    const history = categoryHistory(stateOf([expense('Tesco', OTHER, '2026-01-01')]));
    expect(suggestCategory(history, 'Tesco')).toEqual({ categoryId: FOOD, source: 'keyword' });
  });

  it('needs the same words, not some of them', () => {
    const history = categoryHistory(stateOf([expense('Tesco shop', HOUSEHOLD, '2026-01-01')]));
    expect(historySuggestion(history, 'Tesco')).toBeNull();
    expect(historySuggestion(history, 'Tesco shop big')).toBeNull();
    expect(historySuggestion(history, '')).toBeNull();
  });
});

describe('keyword rule', () => {
  const cases: [string, SeedCategoryId][] = [
    ['Tesco', 'food'],
    ["Sainsbury's big shop", 'food'],
    ['Weekly groceries', 'food'],
    ['Aldi', 'food'],
    ['Co-op', 'food'],
    ['Thames Water', 'water'],
    ['Water bill March', 'water'],
    ['British Gas', 'gas'],
    ['Gas bill', 'gas'],
    ['Octopus', 'utilities'],
    ['Octopus electricity', 'electricity'],
    ['EDF', 'utilities'],
    ['E.ON', 'utilities'],
    ['Shell Energy', 'utilities'],
    ['Council tax April', 'council-tax'],
    ['Broadband', 'internet'],
    ['WiFi', 'internet'],
    ['Wi-Fi', 'internet'],
    ['BT', 'internet'],
    ['BT Sport', 'subscriptions'],
    ['Virgin Media', 'internet'],
    ['O2 phone bill', 'phone'],
    ['Tesco Mobile', 'phone'],
    ['Petrol', 'fuel'],
    ['Diesel at Shell', 'fuel'],
    ['BP', 'fuel'],
    ['Gas station', 'fuel'],
    ['Uber', 'transport'],
    ['Taxis home', 'transport'],
    ['Uber Eats', 'eating-out'],
    ['Train tickets', 'public-transport'],
    ['TfL', 'public-transport'],
    ['Buses', 'public-transport'],
    ['Parking', 'parking'],
    ['Car park', 'parking'],
    ['Restaurants', 'eating-out'],
    ['Takeaway', 'eating-out'],
    ['Fish & chips', 'eating-out'],
    ["Nando's", 'eating-out'],
    ['Rent', 'rent'],
    ['Airbnb', 'accommodation'],
    ['B&B', 'accommodation'],
    ['Flights to Rome', 'travel'],
    ['Primark', 'clothing'],
    ['T-shirt', 'clothing'],
    ['Cinema', 'entertainment'],
    ['B&Q', 'household'],
    ['Toilet roll', 'household'],
    ['Pharmacy', 'health'],
    ['Birthday present', 'gifts'],
    ['Netflix', 'subscriptions'],
    ['Subscriptions', 'subscriptions'],
    ['TESCO STORES LTD 4521', 'food'],
    ['Café', 'eating-out'],
  ];
  it.each(cases)('"%s" is %s', (text, seed) => {
    expect(keywordSuggestion(text)).toBe(id(seed));
  });

  const none: string[] = [
    '',
    '   ',
    '12.50',
    'bpm',
    'BPA free bottle',
    'btw',
    'business lunch at a bus stop and petrol',
    'Gasket',
    'Shellfish',
    'Rental',
    'Training',
    'Parkingham',
    'Ana',
    'Water',
    'Energy drink',
    'Tesco petrol',
    'Iceland',
    'Amazon',
    'Sky',
    'Virgin',
    'Subscriber',
  ];
  it.each(none)('"%s" gives no suggestion', (text) => {
    expect(keywordSuggestion(text)).toBeNull();
  });

  it('a short word never matches inside a longer one', () => {
    expect(keywordSuggestion('ebp')).toBeNull();
    expect(keywordSuggestion('obtain')).toBeNull();
    expect(keywordSuggestion('bus')).toBe(id('public-transport'));
    expect(keywordSuggestion('business')).toBeNull();
  });

  it('a prefix word matches longer words', () => {
    expect(keywordSuggestion('Flight')).toBe(id('travel'));
    expect(keywordSuggestion('Flights')).toBe(id('travel'));
    expect(keywordSuggestion('Grocery run')).toBe(id('food'));
  });

  it('two categories that do not nest give no suggestion', () => {
    expect(keywordSuggestion('Tesco and petrol')).toBeNull();
    expect(keywordSuggestion('Uber and dinner')).toBeNull();
  });

  it('the same category twice is still a suggestion', () => {
    expect(keywordSuggestion('Shell petrol')).toBe(id('fuel'));
    expect(keywordSuggestion('Tesco tesco')).toBe(id('food'));
  });

  it('a sub-category beats its own parent', () => {
    expect(keywordSuggestion('Uber and parking')).toBe(id('parking'));
    expect(keywordSuggestion('Utilities: water bill')).toBe(id('water'));
  });

  it('with no history at all, suggestCategory reads the words', () => {
    expect(suggestCategory(new Map(), 'Petrol')).toEqual({
      categoryId: id('fuel'),
      source: 'keyword',
    });
    expect(suggestCategory(new Map(), 'Lunch money for Ana')).toEqual({
      categoryId: id('eating-out'),
      source: 'keyword',
    });
    expect(suggestCategory(new Map(), 'Ana')).toBeNull();
  });
});

describe('keyword list', () => {
  const entries = Object.entries(CATEGORY_KEYWORDS).flatMap(([seed, list]) =>
    (list ?? []).map((raw) => [seed, raw] as const),
  );

  it('names only default categories, never Other', () => {
    const seeds = new Set(SEED_CATEGORIES.map((c) => c.id));
    for (const [seed] of entries) {
      expect(seeds.has(seed)).toBe(true);
      expect(seed).not.toBe('other');
    }
  });

  it('every entry is in the normal form and a prefix word is long enough', () => {
    for (const [, raw] of entries) expect(() => parseKeyword(raw)).not.toThrow();
    expect(() => parseKeyword('bp*')).toThrow();
    expect(() => parseKeyword('Tesco')).toThrow();
    expect(() => parseKeyword("sainsbury's")).toThrow();
    expect(() => parseKeyword('council  tax')).toThrow();
    expect(MIN_PREFIX_LENGTH).toBe(4);
  });

  it('no entry is listed twice', () => {
    const seen = new Map<string, string>();
    for (const [seed, raw] of entries) {
      expect(seen.get(raw), `${raw} is under ${seen.get(raw)} and ${seed}`).toBeUndefined();
      seen.set(raw, seed);
    }
  });

  it('every entry suggests its own category on its own', () => {
    for (const [seed, raw] of entries) {
      const text = raw.replaceAll('*', '');
      expect(keywordSuggestion(text), raw).toBe(id(seed as SeedCategoryId));
    }
  });
});
