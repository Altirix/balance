/**
 * Active ISO 4217 currencies that people travel with (M3-11). The list gives each currency a
 * display name, a symbol for pickers, and its minor-unit count. It is seed data only. Validation
 * of a code against the exponent table stays in packages/core.
 *
 * Left out on purpose: funds codes (BOV, CLF, COU, MXV, USN, UYI, UYW), the WIR codes (CHE, CHW),
 * metals, XDR and the other special codes, test codes, and codes that are withdrawn or that we
 * believe are withdrawn (ANG, CUC, SLL, SVC).
 */

/** One currency in the seed list. */
export interface CurrencySeed {
  /** Three upper-case letters, ISO 4217. */
  readonly code: string;
  /** English name, short common form, for example "British pound". */
  readonly name: string;
  /** Common local symbol, or the code when no symbol is in common use. */
  readonly symbol: string;
  /** Digits after the decimal point in minor units (ISO 4217 exponent). */
  readonly minorUnits: 0 | 2 | 3;
}

/** Freezes one seed entry, so no caller can change it. */
function seed<const T extends CurrencySeed>(entry: T): Readonly<T> {
  return Object.freeze(entry);
}

/** Active currencies in alphabetical order by code. Frozen, with every entry frozen. */
export const CURRENCIES = Object.freeze([
  seed({ code: 'AED', name: 'UAE dirham', symbol: 'AED', minorUnits: 2 }),
  seed({ code: 'AFN', name: 'Afghan afghani', symbol: 'AFN', minorUnits: 2 }),
  seed({ code: 'ALL', name: 'Albanian lek', symbol: 'L', minorUnits: 2 }),
  seed({ code: 'AMD', name: 'Armenian dram', symbol: 'AMD', minorUnits: 2 }),
  seed({ code: 'AOA', name: 'Angolan kwanza', symbol: 'Kz', minorUnits: 2 }),
  seed({ code: 'ARS', name: 'Argentine peso', symbol: '$', minorUnits: 2 }),
  seed({ code: 'AUD', name: 'Australian dollar', symbol: '$', minorUnits: 2 }),
  seed({ code: 'AWG', name: 'Aruban florin', symbol: 'ƒ', minorUnits: 2 }),
  seed({ code: 'AZN', name: 'Azerbaijani manat', symbol: '₼', minorUnits: 2 }),
  seed({
    code: 'BAM',
    name: 'Bosnia and Herzegovina convertible mark',
    symbol: 'KM',
    minorUnits: 2,
  }),
  seed({ code: 'BBD', name: 'Barbados dollar', symbol: '$', minorUnits: 2 }),
  seed({ code: 'BDT', name: 'Bangladeshi taka', symbol: '৳', minorUnits: 2 }),
  seed({ code: 'BGN', name: 'Bulgarian lev', symbol: 'лв', minorUnits: 2 }),
  seed({ code: 'BHD', name: 'Bahraini dinar', symbol: 'BD', minorUnits: 3 }),
  seed({ code: 'BIF', name: 'Burundian franc', symbol: 'FBu', minorUnits: 0 }),
  seed({ code: 'BMD', name: 'Bermudian dollar', symbol: '$', minorUnits: 2 }),
  seed({ code: 'BND', name: 'Brunei dollar', symbol: '$', minorUnits: 2 }),
  seed({ code: 'BOB', name: 'Boliviano', symbol: 'Bs', minorUnits: 2 }),
  seed({ code: 'BRL', name: 'Brazilian real', symbol: 'R$', minorUnits: 2 }),
  seed({ code: 'BSD', name: 'Bahamian dollar', symbol: '$', minorUnits: 2 }),
  seed({ code: 'BTN', name: 'Bhutanese ngultrum', symbol: 'Nu.', minorUnits: 2 }),
  seed({ code: 'BWP', name: 'Botswana pula', symbol: 'P', minorUnits: 2 }),
  seed({ code: 'BYN', name: 'Belarusian ruble', symbol: 'Br', minorUnits: 2 }),
  seed({ code: 'BZD', name: 'Belize dollar', symbol: '$', minorUnits: 2 }),
  seed({ code: 'CAD', name: 'Canadian dollar', symbol: '$', minorUnits: 2 }),
  seed({ code: 'CDF', name: 'Congolese franc', symbol: 'FC', minorUnits: 2 }),
  seed({ code: 'CHF', name: 'Swiss franc', symbol: 'CHF', minorUnits: 2 }),
  seed({ code: 'CLP', name: 'Chilean peso', symbol: '$', minorUnits: 0 }),
  seed({ code: 'CNY', name: 'Chinese yuan', symbol: '¥', minorUnits: 2 }),
  seed({ code: 'COP', name: 'Colombian peso', symbol: '$', minorUnits: 2 }),
  seed({ code: 'CRC', name: 'Costa Rican colon', symbol: '₡', minorUnits: 2 }),
  seed({ code: 'CUP', name: 'Cuban peso', symbol: '$', minorUnits: 2 }),
  seed({ code: 'CVE', name: 'Cape Verdean escudo', symbol: 'CVE', minorUnits: 2 }),
  seed({ code: 'CZK', name: 'Czech koruna', symbol: 'Kč', minorUnits: 2 }),
  seed({ code: 'DJF', name: 'Djiboutian franc', symbol: 'Fdj', minorUnits: 0 }),
  seed({ code: 'DKK', name: 'Danish krone', symbol: 'kr.', minorUnits: 2 }),
  seed({ code: 'DOP', name: 'Dominican peso', symbol: 'RD$', minorUnits: 2 }),
  seed({ code: 'DZD', name: 'Algerian dinar', symbol: 'DA', minorUnits: 2 }),
  seed({ code: 'EGP', name: 'Egyptian pound', symbol: 'E£', minorUnits: 2 }),
  seed({ code: 'ERN', name: 'Eritrean nakfa', symbol: 'Nfk', minorUnits: 2 }),
  seed({ code: 'ETB', name: 'Ethiopian birr', symbol: 'Br', minorUnits: 2 }),
  seed({ code: 'EUR', name: 'Euro', symbol: '€', minorUnits: 2 }),
  seed({ code: 'FJD', name: 'Fiji dollar', symbol: '$', minorUnits: 2 }),
  seed({ code: 'FKP', name: 'Falkland Islands pound', symbol: '£', minorUnits: 2 }),
  seed({ code: 'GBP', name: 'British pound', symbol: '£', minorUnits: 2 }),
  seed({ code: 'GEL', name: 'Georgian lari', symbol: '₾', minorUnits: 2 }),
  seed({ code: 'GHS', name: 'Ghanaian cedi', symbol: '₵', minorUnits: 2 }),
  seed({ code: 'GIP', name: 'Gibraltar pound', symbol: '£', minorUnits: 2 }),
  seed({ code: 'GMD', name: 'Gambian dalasi', symbol: 'D', minorUnits: 2 }),
  seed({ code: 'GNF', name: 'Guinean franc', symbol: 'FG', minorUnits: 0 }),
  seed({ code: 'GTQ', name: 'Guatemalan quetzal', symbol: 'Q', minorUnits: 2 }),
  seed({ code: 'GYD', name: 'Guyanese dollar', symbol: '$', minorUnits: 2 }),
  seed({ code: 'HKD', name: 'Hong Kong dollar', symbol: 'HK$', minorUnits: 2 }),
  seed({ code: 'HNL', name: 'Honduran lempira', symbol: 'L', minorUnits: 2 }),
  seed({ code: 'HTG', name: 'Haitian gourde', symbol: 'G', minorUnits: 2 }),
  seed({ code: 'HUF', name: 'Hungarian forint', symbol: 'Ft', minorUnits: 2 }),
  seed({ code: 'IDR', name: 'Indonesian rupiah', symbol: 'Rp', minorUnits: 2 }),
  seed({ code: 'ILS', name: 'Israeli new shekel', symbol: '₪', minorUnits: 2 }),
  seed({ code: 'INR', name: 'Indian rupee', symbol: '₹', minorUnits: 2 }),
  seed({ code: 'IQD', name: 'Iraqi dinar', symbol: 'IQD', minorUnits: 3 }),
  seed({ code: 'IRR', name: 'Iranian rial', symbol: 'IRR', minorUnits: 2 }),
  seed({ code: 'ISK', name: 'Icelandic krona', symbol: 'kr', minorUnits: 0 }),
  seed({ code: 'JMD', name: 'Jamaican dollar', symbol: 'J$', minorUnits: 2 }),
  seed({ code: 'JOD', name: 'Jordanian dinar', symbol: 'JD', minorUnits: 3 }),
  seed({ code: 'JPY', name: 'Japanese yen', symbol: '¥', minorUnits: 0 }),
  seed({ code: 'KES', name: 'Kenyan shilling', symbol: 'KSh', minorUnits: 2 }),
  seed({ code: 'KGS', name: 'Kyrgyzstani som', symbol: 'KGS', minorUnits: 2 }),
  seed({ code: 'KHR', name: 'Cambodian riel', symbol: 'KHR', minorUnits: 2 }),
  seed({ code: 'KMF', name: 'Comorian franc', symbol: 'CF', minorUnits: 0 }),
  seed({ code: 'KPW', name: 'North Korean won', symbol: '₩', minorUnits: 2 }),
  seed({ code: 'KRW', name: 'South Korean won', symbol: '₩', minorUnits: 0 }),
  seed({ code: 'KWD', name: 'Kuwaiti dinar', symbol: 'KD', minorUnits: 3 }),
  seed({ code: 'KYD', name: 'Cayman Islands dollar', symbol: '$', minorUnits: 2 }),
  seed({ code: 'KZT', name: 'Kazakhstani tenge', symbol: '₸', minorUnits: 2 }),
  seed({ code: 'LAK', name: 'Lao kip', symbol: '₭', minorUnits: 2 }),
  seed({ code: 'LBP', name: 'Lebanese pound', symbol: 'L£', minorUnits: 2 }),
  seed({ code: 'LKR', name: 'Sri Lankan rupee', symbol: 'Rs', minorUnits: 2 }),
  seed({ code: 'LRD', name: 'Liberian dollar', symbol: '$', minorUnits: 2 }),
  seed({ code: 'LSL', name: 'Lesotho loti', symbol: 'L', minorUnits: 2 }),
  seed({ code: 'LYD', name: 'Libyan dinar', symbol: 'LD', minorUnits: 3 }),
  seed({ code: 'MAD', name: 'Moroccan dirham', symbol: 'DH', minorUnits: 2 }),
  seed({ code: 'MDL', name: 'Moldovan leu', symbol: 'L', minorUnits: 2 }),
  seed({ code: 'MGA', name: 'Malagasy ariary', symbol: 'Ar', minorUnits: 2 }),
  seed({ code: 'MKD', name: 'Macedonian denar', symbol: 'MKD', minorUnits: 2 }),
  seed({ code: 'MMK', name: 'Myanmar kyat', symbol: 'K', minorUnits: 2 }),
  seed({ code: 'MNT', name: 'Mongolian togrog', symbol: '₮', minorUnits: 2 }),
  seed({ code: 'MOP', name: 'Macanese pataca', symbol: 'MOP$', minorUnits: 2 }),
  seed({ code: 'MRU', name: 'Mauritanian ouguiya', symbol: 'UM', minorUnits: 2 }),
  seed({ code: 'MUR', name: 'Mauritian rupee', symbol: 'Rs', minorUnits: 2 }),
  seed({ code: 'MVR', name: 'Maldivian rufiyaa', symbol: 'Rf', minorUnits: 2 }),
  seed({ code: 'MWK', name: 'Malawian kwacha', symbol: 'MK', minorUnits: 2 }),
  seed({ code: 'MXN', name: 'Mexican peso', symbol: '$', minorUnits: 2 }),
  seed({ code: 'MYR', name: 'Malaysian ringgit', symbol: 'RM', minorUnits: 2 }),
  seed({ code: 'MZN', name: 'Mozambican metical', symbol: 'MT', minorUnits: 2 }),
  seed({ code: 'NAD', name: 'Namibian dollar', symbol: 'N$', minorUnits: 2 }),
  seed({ code: 'NGN', name: 'Nigerian naira', symbol: '₦', minorUnits: 2 }),
  seed({ code: 'NIO', name: 'Nicaraguan cordoba', symbol: 'C$', minorUnits: 2 }),
  seed({ code: 'NOK', name: 'Norwegian krone', symbol: 'kr', minorUnits: 2 }),
  seed({ code: 'NPR', name: 'Nepalese rupee', symbol: 'Rs', minorUnits: 2 }),
  seed({ code: 'NZD', name: 'New Zealand dollar', symbol: '$', minorUnits: 2 }),
  seed({ code: 'OMR', name: 'Omani rial', symbol: 'OMR', minorUnits: 3 }),
  seed({ code: 'PAB', name: 'Panamanian balboa', symbol: 'B/.', minorUnits: 2 }),
  seed({ code: 'PEN', name: 'Peruvian sol', symbol: 'S/', minorUnits: 2 }),
  seed({ code: 'PGK', name: 'Papua New Guinean kina', symbol: 'K', minorUnits: 2 }),
  seed({ code: 'PHP', name: 'Philippine peso', symbol: '₱', minorUnits: 2 }),
  seed({ code: 'PKR', name: 'Pakistani rupee', symbol: 'Rs', minorUnits: 2 }),
  seed({ code: 'PLN', name: 'Polish zloty', symbol: 'zł', minorUnits: 2 }),
  seed({ code: 'PYG', name: 'Paraguayan guarani', symbol: '₲', minorUnits: 0 }),
  seed({ code: 'QAR', name: 'Qatari riyal', symbol: 'QR', minorUnits: 2 }),
  seed({ code: 'RON', name: 'Romanian leu', symbol: 'lei', minorUnits: 2 }),
  seed({ code: 'RSD', name: 'Serbian dinar', symbol: 'RSD', minorUnits: 2 }),
  seed({ code: 'RUB', name: 'Russian ruble', symbol: '₽', minorUnits: 2 }),
  seed({ code: 'RWF', name: 'Rwandan franc', symbol: 'FRw', minorUnits: 0 }),
  seed({ code: 'SAR', name: 'Saudi riyal', symbol: 'SAR', minorUnits: 2 }),
  seed({ code: 'SBD', name: 'Solomon Islands dollar', symbol: 'SI$', minorUnits: 2 }),
  seed({ code: 'SCR', name: 'Seychelles rupee', symbol: 'SR', minorUnits: 2 }),
  seed({ code: 'SDG', name: 'Sudanese pound', symbol: 'SDG', minorUnits: 2 }),
  seed({ code: 'SEK', name: 'Swedish krona', symbol: 'kr', minorUnits: 2 }),
  seed({ code: 'SGD', name: 'Singapore dollar', symbol: '$', minorUnits: 2 }),
  seed({ code: 'SHP', name: 'Saint Helena pound', symbol: '£', minorUnits: 2 }),
  seed({ code: 'SLE', name: 'Sierra Leonean leone', symbol: 'Le', minorUnits: 2 }),
  seed({ code: 'SOS', name: 'Somali shilling', symbol: 'SOS', minorUnits: 2 }),
  seed({ code: 'SRD', name: 'Surinamese dollar', symbol: '$', minorUnits: 2 }),
  seed({ code: 'SSP', name: 'South Sudanese pound', symbol: 'SSP', minorUnits: 2 }),
  seed({ code: 'STN', name: 'Sao Tome and Principe dobra', symbol: 'Db', minorUnits: 2 }),
  seed({ code: 'SYP', name: 'Syrian pound', symbol: 'SYP', minorUnits: 2 }),
  seed({ code: 'SZL', name: 'Eswatini lilangeni', symbol: 'L', minorUnits: 2 }),
  seed({ code: 'THB', name: 'Thai baht', symbol: '฿', minorUnits: 2 }),
  seed({ code: 'TJS', name: 'Tajikistani somoni', symbol: 'SM', minorUnits: 2 }),
  seed({ code: 'TMT', name: 'Turkmenistan manat', symbol: 'T', minorUnits: 2 }),
  seed({ code: 'TND', name: 'Tunisian dinar', symbol: 'DT', minorUnits: 3 }),
  seed({ code: 'TOP', name: 'Tongan paanga', symbol: 'T$', minorUnits: 2 }),
  seed({ code: 'TRY', name: 'Turkish lira', symbol: '₺', minorUnits: 2 }),
  seed({ code: 'TTD', name: 'Trinidad and Tobago dollar', symbol: 'TT$', minorUnits: 2 }),
  seed({ code: 'TWD', name: 'New Taiwan dollar', symbol: 'NT$', minorUnits: 2 }),
  seed({ code: 'TZS', name: 'Tanzanian shilling', symbol: 'TSh', minorUnits: 2 }),
  seed({ code: 'UAH', name: 'Ukrainian hryvnia', symbol: '₴', minorUnits: 2 }),
  seed({ code: 'UGX', name: 'Ugandan shilling', symbol: 'USh', minorUnits: 0 }),
  seed({ code: 'USD', name: 'US dollar', symbol: '$', minorUnits: 2 }),
  seed({ code: 'UYU', name: 'Uruguayan peso', symbol: '$', minorUnits: 2 }),
  seed({ code: 'UZS', name: 'Uzbekistan som', symbol: 'UZS', minorUnits: 2 }),
  seed({ code: 'VED', name: 'Venezuelan digital bolivar', symbol: 'Bs.D', minorUnits: 2 }),
  seed({ code: 'VES', name: 'Venezuelan bolivar', symbol: 'Bs.S', minorUnits: 2 }),
  seed({ code: 'VND', name: 'Vietnamese dong', symbol: '₫', minorUnits: 0 }),
  seed({ code: 'VUV', name: 'Vanuatu vatu', symbol: 'VT', minorUnits: 0 }),
  seed({ code: 'WST', name: 'Samoan tala', symbol: 'T', minorUnits: 2 }),
  seed({ code: 'XAF', name: 'Central African CFA franc', symbol: 'FCFA', minorUnits: 0 }),
  seed({ code: 'XCD', name: 'East Caribbean dollar', symbol: '$', minorUnits: 2 }),
  seed({ code: 'XCG', name: 'Caribbean guilder', symbol: 'ƒ', minorUnits: 2 }),
  seed({ code: 'XOF', name: 'West African CFA franc', symbol: 'CFA', minorUnits: 0 }),
  seed({ code: 'XPF', name: 'CFP franc', symbol: 'CFP', minorUnits: 0 }),
  seed({ code: 'YER', name: 'Yemeni rial', symbol: 'YER', minorUnits: 2 }),
  seed({ code: 'ZAR', name: 'South African rand', symbol: 'R', minorUnits: 2 }),
  seed({ code: 'ZMW', name: 'Zambian kwacha', symbol: 'ZK', minorUnits: 2 }),
  seed({ code: 'ZWG', name: 'Zimbabwe gold', symbol: 'ZiG', minorUnits: 2 }),
] as const);

/**
 * Lookup table from code to currency. A Map, so codes such as `__proto__` never match.
 */
const CURRENCY_BY_CODE: ReadonlyMap<string, CurrencySeed> = new Map(
  CURRENCIES.map((currency): [string, CurrencySeed] => [currency.code, currency]),
);

/** Returns the currency with this ISO 4217 code, or undefined when it is not in the list. */
export function currencyByCode(code: string): CurrencySeed | undefined {
  return CURRENCY_BY_CODE.get(code);
}

/** True when the code is in the seed list. */
export function isKnownCurrency(code: string): boolean {
  return CURRENCY_BY_CODE.has(code);
}

/**
 * Codes at the top of a currency picker, in display order. Every code is in `CURRENCIES`.
 * Frozen.
 */
export const COMMON_CURRENCIES: readonly string[] = Object.freeze([
  'GBP',
  'EUR',
  'USD',
  'AUD',
  'CAD',
  'NZD',
  'JPY',
  'CHF',
  'CNY',
  'INR',
  'SGD',
  'HKD',
]);
