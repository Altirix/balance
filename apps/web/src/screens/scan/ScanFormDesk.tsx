// eslint-disable-next-line no-restricted-imports -- the open item is shared by the receipt pane (here) and the items in the form (ItemsView), which only meet in this frame
import { createContext, useContext, useState, type ReactNode } from 'react';
import type { ItemLineDraft } from '../../features/expenses/split-draft';
import { DeskFrame, useDesk } from './ScanDesk';
import type { ScanDesk } from '../expenses/scan-step';
import type { ItemsOpen } from '../expenses/ItemsView';

/** What is open in the items of the form: an item, a charge, or nothing (ItemsView). */
type DeskOpen = ItemsOpen;

/** The frame's desk and what is open, for the items given out in the form (ItemsView inline). */
export interface FormDeskState {
  desk: ReturnType<typeof useDesk>;
  open: DeskOpen;
  setOpen: (open: DeskOpen) => void;
}

const FormDeskContext = createContext<FormDeskState | null>(null);

/** The scan's desk frame around this part of the form; null outside it (a phone). */
export function useFormDeskState(): FormDeskState | null {
  return useContext(FormDeskContext);
}

/**
 * New expense as the scan's last step on a wide window (board ScanItemsDeskAssign): the receipt
 * keeps its place on the left, the form takes the list's column with the items given out in its
 * Items tab, and the open item has the column on the right. A tap on a read line opens its item
 * (and `onLine` shows the Items tab). Elsewhere the form shows as it is.
 */
export function ScanFormDesk(props: {
  desk: ScanDesk;
  lines: readonly ItemLineDraft[];
  onLine: () => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState<DeskOpen>(null);
  const openId = open !== null && 'line' in open ? open.line : null;
  const desk = useDesk(openId, true);
  const pane = props.desk.pane(props.lines) ?? null;
  if (!desk.wide) return props.children;
  return (
    <FormDeskContext.Provider value={{ desk, open, setOpen }}>
      <DeskFrame
        desk={desk}
        openId={openId}
        pane={
          pane === null
            ? null
            : {
                ...pane,
                onLine: (id: string) => {
                  setOpen({ line: id, isNew: false });
                  props.onLine();
                },
              }
        }
      >
        {props.children}
      </DeskFrame>
    </FormDeskContext.Provider>
  );
}
