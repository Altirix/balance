/**
 * Balance of each member in base-currency minor units, keyed by member ID.
 * + means the member is owed, - means the member owes (glossary).
 * Maps that core returns iterate in canonical member order (G5).
 */
export type Balances = ReadonlyMap<string, number>;

/**
 * A payment from `from` to `to`: a suggested transfer (section 7) or a settlement preview.
 * `amount` is an integer > 0 in base minor units.
 */
export interface Transfer {
  readonly from: string;
  readonly to: string;
  readonly amount: number;
}
