import type { Payer, Share, Split, SplitMethod } from '@balance/schema';

/** One computed share in original minor units. The base amount is added by the currency step (M3). */
export type ShareLine = Pick<Share, 'member_id' | 'amount'>;

/** One payer line in original minor units. The base amount is added by the currency step (M3). */
export type PayerLine = Pick<Payer, 'member_id' | 'amount'>;

/** Group facts that split validation needs. */
export interface SplitContext {
  /** IDs of the members of the group (section 2.3, UNKNOWN_MEMBER). */
  readonly memberIds: ReadonlySet<string> | readonly string[];
}

/** Context after normalization, as handlers receive it. */
export interface ResolvedSplitContext {
  readonly memberIds: ReadonlySet<string>;
}

/** Inputs of one split method, taken from the schema `Split` union. */
export type SplitInputsOf<M extends SplitMethod> = Extract<Split, { method: M }>['inputs'];

/**
 * Makes the share lines for one split method.
 * `total` is already checked: a non-zero amount in range. The handler checks its own inputs.
 * The dispatcher checks the result again (sum, sign, members), so a handler cannot break D10.
 */
export type SplitHandler<M extends SplitMethod> = (
  total: number,
  inputs: SplitInputsOf<M>,
  context: ResolvedSplitContext,
) => ShareLine[];

/** One handler for each split method. */
export type SplitHandlerRegistry = { readonly [M in SplitMethod]: SplitHandler<M> };
