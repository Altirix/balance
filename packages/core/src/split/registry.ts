import { itemShares } from './item';
import { equalShares, exactShares, percentShares, weightShares } from './methods';
import type { SplitHandlerRegistry } from './types';

/**
 * The handler for each split method. `computeShares()` looks the method up here.
 * A new method adds one entry; the dispatcher and its result checks stay as they are.
 */
export const SPLIT_HANDLERS: SplitHandlerRegistry = {
  equal: equalShares,
  exact: exactShares,
  percent: percentShares,
  weight: weightShares,
  item: itemShares,
};
