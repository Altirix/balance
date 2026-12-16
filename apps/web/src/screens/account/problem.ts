import type { AccountProblem } from '../../features/account/flows';
import { t } from '../../i18n';

/** The text of an account problem. */
export function problemText(problem: AccountProblem): string {
  const e = t.account.errors;
  switch (problem) {
    case 'cancelled':
      return e.cancelled;
    case 'passkey':
      return e.passkey;
    case 'session':
      return e.session;
    case 'code':
      return t.account.recover.wrong;
    case 'last_passkey':
      return t.account.passkeys.last;
    case 'busy':
      return e.busy;
    case 'offline':
      return t.account.offline;
    default:
      return e.failed;
  }
}
