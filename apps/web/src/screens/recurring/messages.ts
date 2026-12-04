import type { RecurrenceErrorCode } from '@balance/core';
import { t } from '../../i18n';

/** Message for a reason that core gives against a bill. */
export function recurrenceIssueMessage(code: RecurrenceErrorCode): string {
  return t.recurring.issues[code];
}
