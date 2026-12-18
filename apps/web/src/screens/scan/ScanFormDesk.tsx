import type { ReactNode } from 'react';
import type { ItemLineDraft } from '../../features/expenses/split-draft';
import { DeskFrame, useDesk } from './ScanDesk';
import type { ScanDesk } from '../expenses/scan-step';

/**
 * New expense as the scan's last step on a wide window (board ScanItemsDeskForm): the receipt
 * keeps its place on the left and the form takes the list's column, so the three steps of the
 * scan line up. A tap on a read line opens Assign items. Elsewhere the form shows as it is.
 */
export function ScanFormDesk(props: {
  desk: ScanDesk;
  lines: readonly ItemLineDraft[];
  onLine: () => void;
  children: ReactNode;
}) {
  const desk = useDesk(null, true);
  const pane = props.desk.pane(props.lines) ?? null;
  if (!desk.wide) return props.children;
  return (
    <DeskFrame
      desk={desk}
      openId={null}
      pane={pane === null ? null : { ...pane, onLine: props.onLine }}
    >
      {props.children}
    </DeskFrame>
  );
}
