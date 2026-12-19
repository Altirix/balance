import { CodedError } from '../money/errors';

/**
 * Split and payer error codes: sections 1.3, 2.3 and 3 of 04 Algorithms. Rules the spec gives no
 * code for are named here (RECEIPT_TOO_LARGE: M5 review U1; ITEM_TAX_*: section 3.11).
 */
export type SplitErrorCode =
  | 'EXPENSE_ZERO'
  | 'NO_PARTICIPANTS'
  | 'UNKNOWN_MEMBER'
  | 'PAYERS_SUM_MISMATCH'
  | 'SIGN_MISMATCH'
  | 'MONEY_NOT_INTEGER'
  | 'MONEY_OUT_OF_RANGE'
  | 'DUPLICATE_MEMBER'
  | 'NO_PAYERS'
  | 'SHARES_SUM_MISMATCH'
  | 'PERCENT_OUT_OF_RANGE'
  | 'PERCENT_SUM_MISMATCH'
  | 'WEIGHT_OUT_OF_RANGE'
  | 'WEIGHT_SUM_ZERO'
  | 'METHOD_UNKNOWN'
  | 'NO_ASSIGNED_ITEMS'
  | 'RECEIPT_TOTAL_MISMATCH'
  | 'ITEM_UNASSIGNED'
  | 'ITEM_WEIGHT_SUM_ZERO'
  | 'ITEM_AMOUNT_NEGATIVE'
  | 'ITEM_DISCOUNT_EXCEEDS_ITEMS'
  | 'ITEM_REFUND_UNSUPPORTED'
  | 'ITEM_SUBTOTAL_NEGATIVE'
  | 'RECEIPT_TOO_LARGE'
  | 'ITEM_TAX_GROUP_DUPLICATE'
  | 'ITEM_TAX_CODE_UNKNOWN'
  | 'ITEM_TAX_GROUPS_EXCEED_TAX'
  | 'ITEM_TAX_GROUP_EMPTY';

export class SplitError extends CodedError<SplitErrorCode> {
  override name = 'SplitError';

  constructor(
    code: SplitErrorCode,
    message: string,
    readonly memberId: string | null = null,
  ) {
    super(code, message);
  }
}
