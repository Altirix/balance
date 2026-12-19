import type { Payer, Share, Split, SplitMethod } from '@balance/schema';

/** Lines in original minor units; the currency step adds the base amounts. */
export type ShareLine = Pick<Share, 'member_id' | 'amount'>;
export type PayerLine = Pick<Payer, 'member_id' | 'amount'>;

export interface SplitContext {
  readonly memberIds: ReadonlySet<string> | readonly string[];
}

export interface ResolvedSplitContext {
  readonly memberIds: ReadonlySet<string>;
}

export type SplitInputsOf<M extends SplitMethod> = Extract<Split, { method: M }>['inputs'];

export type SplitInputsByMethod = { readonly [M in SplitMethod]: SplitInputsOf<M> };

/**
 * Makes the share lines of one method from a checked total. The dispatcher checks the result
 * again (sum, sign, members), so a handler cannot break D10.
 */
export type SplitHandler<M extends SplitMethod> = (
  total: number,
  inputs: SplitInputsByMethod[M],
  context: ResolvedSplitContext,
) => ShareLine[];

export type SplitHandlerRegistry = { readonly [M in SplitMethod]: SplitHandler<M> };
