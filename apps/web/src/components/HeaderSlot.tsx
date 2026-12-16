import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

/**
 * The header pill of the app shell holds the screen's own bar: its back button, title and action
 * (boards "Balance redesign mockup": every phone board draws the screen title in the pill). A
 * screen renders `ScreenBar`; the shell gives it the pill through this context. Outside the shell
 * (unit tests, a view that is not a route) the bar renders where it stands.
 */
interface HeaderSlot {
  target: HTMLElement | null;
  /** Counts the screen bars mounted now, so the shell draws its default bar only when none is. */
  claim: () => () => void;
}

const HeaderSlotContext = createContext<HeaderSlot | null>(null);

export function useHeaderSlotState(): {
  slot: HeaderSlot;
  setTarget: (el: HTMLElement | null) => void;
  claimed: boolean;
} {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [claims, setClaims] = useState(0);
  const slot = useMemo<HeaderSlot>(
    () => ({
      target,
      claim: () => {
        setClaims((n) => n + 1);
        return () => setClaims((n) => n - 1);
      },
    }),
    [target],
  );
  return { slot, setTarget, claimed: claims > 0 };
}

export function HeaderSlotProvider({ slot, children }: { slot: HeaderSlot; children: ReactNode }) {
  return <HeaderSlotContext.Provider value={slot}>{children}</HeaderSlotContext.Provider>;
}

/** The screen's bar, drawn in the shell's header pill. */
export function ScreenBar({ children }: { children: ReactNode }) {
  const slot = useContext(HeaderSlotContext);
  const claim = slot?.claim;
  useLayoutEffect(() => claim?.(), [claim]);
  if (slot === null) return <div className="screen-bar screen-bar--inline">{children}</div>;
  if (slot.target === null) return null;
  return createPortal(children, slot.target);
}
