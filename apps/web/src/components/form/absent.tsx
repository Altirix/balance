import type { ReactNode } from 'react';
import { t } from '../../i18n';

/**
 * The red line under a name: "Left 5 Jun" (a screen reader also hears ", before this date") or
 * "Not in the group on this date".
 */
export function absentLine(left: string | null): ReactNode {
  const s = t.sheets.split;
  if (left === null) return s.notInGroup;
  return (
    <>
      {s.leftOn(left)}
      <span className="sr-only">{s.leftBefore}</span>
    </>
  );
}
