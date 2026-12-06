import type { MemberId, PresetCreatedPayload, PresetSplit, Split } from '@balance/schema';
import { allocate, compareMemberIds } from '../money/allocate';
import { assertCurrencyCode } from '../money/currency';
import { MoneyError } from '../money/errors';
import { computeShares } from '../split/compute';
import { SplitError } from '../split/errors';
import { SPLIT_PERCENT_TOTAL_BP } from '../split/limits';
import type { ShareLine } from '../split/types';
import { exactSum } from '../split/validate';
import type { PresetIssue, PresetWarning } from './errors';
import { validatePresetSplit } from './validate';

/** Result of `applyPreset()`: the form input and shares, or one issue. Expected failures never throw. */
export type ApplyPresetResult =
  | {
      readonly ok: true;
      /** Split input for the expense form. The user can still edit it before saving. */
      readonly split: Split;
      /** Shares in original minor units, from `computeShares()` of `split`. Sum to the amount. */
      readonly shares: ShareLine[];
      /** Notes for the UI. Empty when every preset member is active. */
      readonly warnings: PresetWarning[];
    }
  | { readonly ok: false; readonly error: PresetIssue };

function fail(
  code: PresetIssue['code'],
  message: string,
  memberId: string | null = null,
): ApplyPresetResult {
  return { ok: false, error: { code, message, memberId } };
}

/**
 * Applies a preset to a new expense (04 Algorithms sections 6.2 and 6.3, F07).
 * `activeMembers` are the member IDs active on the expense date; the caller computes them.
 * - All preset members active: the preset split is used unchanged.
 * - Some inactive: they are dropped, with one `MEMBER_DROPPED` warning each. Weights stay as they
 *   are. Percents are rescaled to 10000 basis points (largest remainder, `PERCENT_RESCALED`),
 *   because the percent method needs that sum.
 * - No usable member left (none active, or the rest all weigh 0): equal split among the active
 *   members with `FALLBACK_EQUAL`. Without any active member the result is `NO_ACTIVE_MEMBERS`.
 * The preset is never changed. Invalid amount, currency or preset give an `ok: false` value.
 */
export function applyPreset(
  preset: PresetCreatedPayload,
  amount: number,
  currency: string,
  activeMembers: ReadonlySet<string> | readonly string[],
): ApplyPresetResult {
  return applyPresetSplit(preset.split, amount, currency, activeMembers);
}

/**
 * `applyPreset()` for a percent or weight split without the preset name. Recurring bills use it
 * (section 8), so a recurring run and a manual expense with the same preset get the same split
 * and the same shares.
 */
export function applyPresetSplit(
  split: PresetSplit,
  amount: number,
  currency: string,
  activeMembers: ReadonlySet<string> | readonly string[],
): ApplyPresetResult {
  try {
    assertCurrencyCode(currency);
  } catch (error) {
    if (!(error instanceof MoneyError)) throw error;
    return fail('CURRENCY_UNKNOWN', error.message);
  }
  const [problem] = validatePresetSplit(split);
  if (problem !== undefined) return fail(problem.code, problem.message, problem.memberId);
  const active = new Set<string>(activeMembers);
  const warnings: PresetWarning[] = [];
  const built = buildSplit(split, active, warnings);
  if (built === null) return fail('NO_ACTIVE_MEMBERS', 'no member is active on the expense date');
  try {
    const memberIds = new Set<string>(
      built.method === 'equal' || built.method === 'item'
        ? [...active]
        : built.inputs.participants.map((p) => p.member_id),
    );
    const shares = computeShares(amount, built, { memberIds });
    return { ok: true, split: built, shares, warnings };
  } catch (error) {
    if (!(error instanceof SplitError)) throw error;
    return fail(error.code, error.message, error.memberId);
  }
}

/** Drops inactive rows and rescales or falls back. Returns null when nobody is active. */
function buildSplit(
  split: Extract<Split, { method: 'percent' | 'weight' }>,
  active: ReadonlySet<string>,
  warnings: PresetWarning[],
): Split | null {
  const rows: readonly { member_id: MemberId; weight: number }[] =
    split.method === 'percent'
      ? split.inputs.participants.map((p) => ({ member_id: p.member_id, weight: p.basis_points }))
      : split.inputs.participants.map((p) => ({ member_id: p.member_id, weight: p.thousandths }));
  const kept = rows.filter((r) => active.has(r.member_id));
  for (const r of rows) {
    if (active.has(r.member_id)) continue;
    warnings.push({
      code: 'MEMBER_DROPPED',
      message: `${r.member_id} is not active and was left out of the split`,
      memberId: r.member_id,
    });
  }
  if (kept.length === rows.length) return split;
  if (exactSum(kept.map((r) => r.weight)) === 0n) {
    if (active.size === 0) return null;
    warnings.push({
      code: 'FALLBACK_EQUAL',
      message:
        'no preset member with a share is active, so the split is equal among active members',
      memberId: null,
    });
    const ids = [...active].sort(compareMemberIds) as MemberId[];
    return { method: 'equal', inputs: { participants: ids.map((member_id) => ({ member_id })) } };
  }
  if (split.method === 'weight') {
    return {
      method: 'weight',
      inputs: {
        participants: kept.map((r) => ({ member_id: r.member_id, thousandths: r.weight })),
      },
    };
  }
  warnings.push({
    code: 'PERCENT_RESCALED',
    message: 'percents were rescaled to add up to 100% after dropping inactive members',
    memberId: null,
  });
  const scaled = allocate(
    SPLIT_PERCENT_TOTAL_BP,
    kept.map((r) => r.member_id),
    kept.map((r) => r.weight),
  );
  return {
    method: 'percent',
    inputs: {
      participants: kept.map((r, i) => ({
        member_id: r.member_id,
        basis_points: scaled[i] as number,
      })),
    },
  };
}
