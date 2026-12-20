// eslint-disable-next-line no-restricted-imports -- the open item is shared by the receipt pane (here) and the items in the form (ItemsView), which only meet in this frame
import { createContext, useContext, useState, type ReactNode } from 'react';
import type { ItemLineDraft } from '../../features/expenses/split';
import { DeskFrame, useDesk } from './ScanDesk';
import type { ScanDesk } from '../expenses/scan-step';
import type { ItemsOpen } from '../expenses/ItemsView';

export interface FormDeskState {
  desk: ReturnType<typeof useDesk>;
  open: ItemsOpen;
  setOpen: (open: ItemsOpen) => void;
}

const FormDeskContext = createContext<FormDeskState | null>(null);

/** Null outside the frame (a phone). */
export function useFormDeskState(): FormDeskState | null {
  return useContext(FormDeskContext);
}

/**
 * New expense as the scan's last step on a wide window (board ScanItemsDeskAssign): the receipt on
 * the left, the form in the list's column. A tap on a read line opens its item (and `onLine`
 * shows the Items tab).
 */
export function ScanFormDesk(props: {
  desk: ScanDesk;
  lines: readonly ItemLineDraft[];
  onLine: () => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState<ItemsOpen>(null);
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
                  setOpen({ line: id });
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
