import { deleteExpense, updateExpense } from '../expenses/actions';
import { savedRuns, type CheckPlan } from './plan';

/**
 * Saves a checked bill: each run that changes is an edit of its expense, from the version the
 * check was planned on, and a run the bill brings to nothing is deleted. Each is its own entry
 * in the activity log, with its own Undo. Returns how many runs changed.
 */
export async function saveBillCheck(
  who: { groupId: string; memberId: string },
  plan: CheckPlan,
): Promise<number> {
  const runs = savedRuns(plan);
  for (const r of runs) {
    if (r.payload === null) await deleteExpense(who, r.run.id, r.run.version);
    else await updateExpense(who, r.run.id, r.run.version, r.payload);
  }
  return runs.length;
}
