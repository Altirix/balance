import type { PaymentProvider } from '@balance/schema';

/** One contract case: the request in, the exact URL out. These strings are the contract. */
export interface LinkFixture {
  name: string;
  provider: PaymentProvider;
  handle: string;
  amount: number;
  currency: string;
  note?: string;
  url: string;
}

export const LINK_FIXTURES: readonly LinkFixture[] = [
  {
    name: 'monzo with a note that needs encoding',
    provider: 'monzo',
    handle: 'anna-lee',
    amount: 1250,
    currency: 'GBP',
    note: 'Rent & bills (June)',
    url: 'https://monzo.me/anna-lee/12.50?d=Rent%20%26%20bills%20%28June%29',
  },
  {
    name: 'monzo without a note',
    provider: 'monzo',
    handle: 'annalee3',
    amount: 5,
    currency: 'GBP',
    url: 'https://monzo.me/annalee3/0.05',
  },
  {
    name: 'revolut in euro, amount in minor units',
    provider: 'revolut',
    handle: 'anna.lee',
    amount: 1250,
    currency: 'EUR',
    url: 'https://revolut.me/anna.lee?currency=EUR&amount=1250',
  },
  {
    name: 'revolut in a zero decimal currency',
    provider: 'revolut',
    handle: 'annalee',
    amount: 1500,
    currency: 'JPY',
    url: 'https://revolut.me/annalee?currency=JPY&amount=1500',
  },
  {
    name: 'paypal with two decimals',
    provider: 'paypal',
    handle: 'AnnaLee',
    amount: 3000,
    currency: 'GBP',
    url: 'https://www.paypal.me/AnnaLee/30.00GBP',
  },
  {
    name: 'paypal with zero decimals',
    provider: 'paypal',
    handle: 'AnnaLee',
    amount: 1500,
    currency: 'JPY',
    url: 'https://www.paypal.me/AnnaLee/1500JPY',
  },
  {
    name: 'venmo with a note',
    provider: 'venmo',
    handle: 'anna-lee',
    amount: 1250,
    currency: 'USD',
    note: 'Pizza night',
    url: 'https://venmo.com/anna-lee?txn=pay&amount=12.50&note=Pizza%20night',
  },
  {
    name: 'venmo note with marks that must be encoded',
    provider: 'venmo',
    handle: 'anna_lee',
    amount: 100,
    currency: 'USD',
    note: "a=b&c='d'#e",
    url: 'https://venmo.com/anna_lee?txn=pay&amount=1.00&note=a%3Db%26c%3D%27d%27%23e',
  },
];

/** Provider and currency pairs the table refuses. */
export const UNSUPPORTED: readonly (readonly [PaymentProvider, string])[] = [
  ['monzo', 'EUR'],
  ['monzo', 'USD'],
  ['venmo', 'GBP'],
  ['venmo', 'EUR'],
  ['paypal', 'KWD'],
  ['paypal', 'INR'],
  ['revolut', 'KWD'],
  ['revolut', 'BHD'],
  ['monzo', 'KWD'],
  ['venmo', 'BHD'],
];

/** Handles that must never reach a URL, for every provider. */
export const HOSTILE_HANDLES: readonly string[] = [
  '',
  ' ',
  '../admin',
  '..',
  '.',
  'a/b',
  'a\\b',
  'a?b=c',
  'a#frag',
  'a b',
  'a\nb',
  'ab\n',
  'a\u0000b',
  '%2e%2e%2f',
  '%00',
  'https://evil.example/pay',
  '//evil.example',
  'javascript:alert(1)',
  'data:text/html,x',
  "a'b",
  'a"b',
  'a<b>',
  'a@evil.example',
  'evil.example:443',
  'user:pass@host',
  '‮evil',
  'café',
  'ａｂｃｄ',
  'a​b',
  'x'.repeat(5000),
];

/** Valid IBANs (from the registry examples) and broken ones. */
export const IBANS_OK = [
  'GB29NWBK60161331926819',
  'DE89370400440532013000',
  'FR1420041010050500013M02606',
  'NL91ABNA0417164300',
] as const;
export const IBANS_BAD = [
  'GB29NWBK60161331926818',
  'DE89370400440532013001',
  'XX',
  'GB29 NWBK 6016 1331 9268 1',
  '1234567890123456',
] as const;
