import { BASIS_POINTS_TOTAL, MAX_WEIGHT_THOUSANDTHS, type ServiceSplit } from '@balance/schema';

/** Basis points that percent inputs must sum to: 100% (section 2.2). */
export const SPLIT_PERCENT_TOTAL_BP = BASIS_POINTS_TOTAL;

/** Largest percent input for one participant, in basis points (section 2.2). */
export const SPLIT_PERCENT_MAX_BP = BASIS_POINTS_TOTAL;

/** Largest weight input for one participant, in thousandths (section 2.2). */
export const SPLIT_WEIGHT_MAX_THOUSANDTHS = MAX_WEIGHT_THOUSANDTHS;

/** Fewest participant rows a split can have (section 2.2, equal: at least 1 participant). */
export const SPLIT_MIN_PARTICIPANTS = 1;

/** Fewest payer lines an expense can have (section 2.5). */
export const SPLIT_MIN_PAYERS = 1;

/** Largest assignment weight of one item assignee (section 3.2, schema `ItemAssignee`). */
export const SPLIT_ITEM_WEIGHT_MAX = MAX_WEIGHT_THOUSANDTHS;

/** Service split of an item split whose `service_split` is absent: in proportion (section 3.16). */
export const SPLIT_SERVICE_DEFAULT: Readonly<ServiceSplit> = Object.freeze({
  mode: 'proportional',
});
