import type { SecurityOutcome } from '../../group/security';
import { t } from '../../i18n';

const s = t.security.pin;

/** Plain text for an outcome that did not work. Never a status code or server text. */
export function outcomeMessage(outcome: Exclude<SecurityOutcome, { kind: 'done' }>): string {
  switch (outcome.kind) {
    case 'incorrect':
      return s.errorIncorrect;
    case 'too-many':
      return s.errorTooMany;
    case 'unreachable':
      return s.errorUnreachable;
    case 'link-invalid':
      return s.errorLink;
    case 'pin-required':
      return s.errorNeedsPin;
    case 'failed':
      return s.errorFailed;
  }
}
