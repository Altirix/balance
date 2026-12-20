import { deleteExpense, updateExpense } from '../expenses/data';
import { savedRuns, type CheckPlan } from './plan';

/** Each run is its own edit (or delete) from the version planned on, with its own Undo. */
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
