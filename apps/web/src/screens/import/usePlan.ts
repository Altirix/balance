import { useEffect, useState } from 'react';
import type { ImportPlan } from '@balance/core';
import type { ImportFile, ImportRunner, PlanInput } from '../../features/import';

/**
 * Plans the file in the worker for each new `input`: `onPlan` gets null while a plan is made, then
 * the plan. Returns true when the worker failed.
 */
export function usePlan(
  runner: ImportRunner,
  file: ImportFile,
  input: PlanInput | null,
  onPlan: (plan: ImportPlan | null) => void,
): boolean {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (input === null) return;
    let live = true;
    onPlan(null);
    setFailed(false);
    runner
      .plan(file, input)
      .then((made) => {
        if (live) onPlan(made);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
    // `onPlan` is stable for the screen; a new `input` is the only reason to plan again.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `onPlan` is stable, see above
  }, [runner, file, input]);
  return failed;
}
