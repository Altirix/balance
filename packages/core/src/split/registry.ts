import { SplitError } from './errors';
import { equalShares, exactShares, percentShares, weightShares } from './methods';
import type { SplitHandler, SplitHandlerRegistry } from './types';

/** Placeholder for the item split. M1-04 replaces this entry with its handler. */
const itemNotImplemented: SplitHandler<'item'> = () => {
  throw new SplitError(
    'METHOD_NOT_IMPLEMENTED',
    'split method "item" is not implemented in this unit (M1-03); it comes in M1-04',
  );
};

/**
 * The handler for each split method. `computeShares()` looks the method up here.
 * A new method adds one entry; the dispatcher and its result checks stay as they are.
 */
export const SPLIT_HANDLERS: SplitHandlerRegistry = {
  equal: equalShares,
  exact: exactShares,
  percent: percentShares,
  weight: weightShares,
  item: itemNotImplemented,
};
