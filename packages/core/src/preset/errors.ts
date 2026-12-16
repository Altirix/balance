import type { MoneyErrorCode } from '../money/errors';
import type { SplitErrorCode } from '../split/errors';

/**
 * Error codes for presets. Split and money codes pass through from the shared validators.
 * `PRESET_NAME_INVALID`, `PRESET_METHOD_UNSUPPORTED` and `NO_ACTIVE_MEMBERS` are new here
 * (04 Algorithms section 6.3 allows percent and weight presets only; section 6.2 fallback).
 */
export type PresetErrorCode =
  | SplitErrorCode
  | Extract<MoneyErrorCode, 'CURRENCY_UNKNOWN'>
  | 'PRESET_NAME_INVALID'
  | 'PRESET_METHOD_UNSUPPORTED'
  | 'NO_ACTIVE_MEMBERS';

/** One reason a preset or an application of it is invalid. Returned as a value, never thrown. */
export interface PresetIssue {
  readonly code: PresetErrorCode;
  readonly message: string;
  /** The member the issue is about, when there is one. */
  readonly memberId: string | null;
}

/** Codes of warnings the UI shows after a preset is applied. */
export type PresetWarningCode = 'MEMBER_DROPPED' | 'PERCENT_RESCALED' | 'FALLBACK_EQUAL';

/** A non-blocking note about an applied preset. The preset itself never changes (section 6.3). */
export interface PresetWarning {
  readonly code: PresetWarningCode;
  readonly message: string;
  /** Set for `MEMBER_DROPPED`. */
  readonly memberId: string | null;
}
