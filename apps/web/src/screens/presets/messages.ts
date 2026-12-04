import type { PresetIssue } from '@balance/core';
import { t } from '../../i18n';

/** Message for a reason that core gives for a preset. Split reasons use the split messages. */
export function presetIssueMessage(issue: PresetIssue): string {
  const own: Partial<Record<PresetIssue['code'], string>> = t.presets.issues;
  const split: Partial<Record<PresetIssue['code'], string>> = t.expenses.split.errors;
  return own[issue.code] ?? split[issue.code] ?? t.presets.issueFallback;
}
