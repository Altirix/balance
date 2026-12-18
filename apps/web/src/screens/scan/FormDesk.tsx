// eslint-disable-next-line no-restricted-imports -- the side columns' DOM nodes, set by their ref callbacks, are where the receipt and the open item portal to
import { createContext, useContext, useState, type ReactNode } from 'react';
import { useWide } from '../../features/layout/wide';
import '../../styles/scan-desk.css';

/*
 * Kept apart from ScanDesk.tsx, which loads the receipt pane: the expense form loads with the
 * start page, the pane only on a wide window.
 */

/** The columns a scan's form gives its items on a wide window: the receipt's and the open item's. */
export interface DeskSlots {
  receipt: HTMLElement | null;
  item: HTMLElement | null;
}

const DeskSlotsContext = createContext<DeskSlots | null>(null);

/**
 * A scan's New expense on a wide window (board DesktopScanForm): the whole receipt on the left
 * and the open item on the right, both floating as the form scrolls, and the form between them
 * with the items to give out on its Items tab, so there is no Assign items screen to go to. On a
 * phone, or when `on` is false, it is just the form.
 */
export function FormDesk(props: { on: boolean; children: ReactNode }) {
  const wide = useFormDesk(props.on);
  const [receipt, setReceipt] = useState<HTMLElement | null>(null);
  const [item, setItem] = useState<HTMLElement | null>(null);
  if (!wide) return props.children;
  return (
    <div className="scan-desk scan-desk--form">
      <div className="scan-desk__receipt" ref={setReceipt} />
      <div className="scan-desk__list">
        <DeskSlotsContext.Provider value={{ receipt, item }}>
          {props.children}
        </DeskSlotsContext.Provider>
      </div>
      <div className="scan-desk__side">
        <div className="scan-desk__item" ref={setItem} />
      </div>
    </div>
  );
}

/** The columns of the FormDesk around this part of the form; null outside one (a phone). */
export function useDeskSlots(): DeskSlots | null {
  return useContext(DeskSlotsContext);
}

/** Whether a scan's form shows as the FormDesk: on a wide window, when it is a scan's (`on`). */
export function useFormDesk(on: boolean): boolean {
  return useWide() && on;
}
