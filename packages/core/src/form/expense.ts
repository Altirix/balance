import { IsoDate } from '@balance/schema';
import { money, negate } from '../money/index';
import { type AmountError, parseAmountText } from './amount';
import { titleErrorOf, type TitleError } from './name';
import { evaluatePayers, type PayersDraft, type PayersEvaluation } from './payers';

/*
 * The checks every expense-like form shares: Add and Edit expense (and a refund entered on its
 * own), the recurring bill, and the review of a scanned receipt. Each form adds its own fields
 * (the split, the schedule, the receipt lines); these are checked once, here.
 */

/** The fields of an expense the person fills in, the same in every form that makes one. */
export interface ExpenseFields {
  title: string;
  /** `YYYY-MM-DD` in the group time zone. */
  date: string;
  categoryId: string;
  /** The one payer, while `payers.several` is false. */
  payerId: string;
  payers: PayersDraft;
}

export interface FieldContext {
  currency: string;
  groupMemberIds: readonly string[];
}

export interface AmountCheck {
  /** Signed total in minor units, or null while the amount field is not valid. */
  total: number | null;
  amountError: { error: AmountError; digits: number } | null;
}

/** The amount field: always typed positive; `refund` makes the total negative (D31). */
export function checkAmount(text: string, currency: string, refund = false): AmountCheck {
  const parsed = parseAmountText(text, currency);
  if (!parsed.ok)
    return { total: null, amountError: { error: parsed.error, digits: parsed.digits } };
  const total = refund ? negate(money(parsed.amount, currency)).amount : parsed.amount;
  return { total, amountError: null };
}

export interface ExpenseChecks {
  titleError: TitleError | null;
  dateError: boolean;
  /** One payer who is not in the group. */
  payerError: boolean;
  /** Null while one payer is chosen. */
  payers: PayersEvaluation | null;
}

/** Description, date and who paid, against `total` (null while it is not known). */
export function checkExpenseFields(
  fields: Pick<ExpenseFields, 'title' | 'date' | 'payerId' | 'payers'>,
  total: number | null,
  ctx: FieldContext,
): ExpenseChecks {
  const { several } = fields.payers;
  return {
    titleError: titleErrorOf(fields.title),
    dateError: !IsoDate.safeParse(fields.date).success,
    payerError: !several && !ctx.groupMemberIds.includes(fields.payerId),
    payers: several ? evaluatePayers(fields.payers, { ...ctx, total }) : null,
  };
}

/** True when none of the shared checks has a problem. */
export function expenseFieldsOk(checks: ExpenseChecks): boolean {
  return (
    checks.titleError === null &&
    !checks.dateError &&
    !checks.payerError &&
    (checks.payers?.valid ?? true)
  );
}
