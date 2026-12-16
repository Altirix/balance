import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

/*
 * Places of the app shell that a screen fills from inside its own tree:
 * - the header pill holds the screen's bar: back button, title and action (every phone board
 *   draws the screen title in the pill). A screen renders `ScreenBar`.
 * - the side column of a wide window holds what the desktop boards draw on the right
 *   (Desktop: the group card, transfers, By day). A screen renders `Side`.
 * The shell gives each place through a context. Outside the shell (unit tests, a view that is not
 * a route) the content renders where it stands.
 */
interface Slot {
  target: HTMLElement | null;
  /** Counts the fills mounted now, so the shell draws its default only when there is none. */
  claim: () => () => void;
}

/** One place of the shell: its state hook for the shell, its provider and its fill. */
function createSlot(inlineClass: string) {
  const Context = createContext<Slot | null>(null);

  function useSlotState(): {
    slot: Slot;
    setTarget: (el: HTMLElement | null) => void;
    claimed: boolean;
  } {
    const [target, setTarget] = useState<HTMLElement | null>(null);
    const [claims, setClaims] = useState(0);
    const slot = useMemo<Slot>(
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

  function Provider({ slot, children }: { slot: Slot; children: ReactNode }) {
    return <Context.Provider value={slot}>{children}</Context.Provider>;
  }

  function Fill({ children }: { children: ReactNode }) {
    const slot = useContext(Context);
    const claim = slot?.claim;
    useLayoutEffect(() => claim?.(), [claim]);
    if (slot === null) return <div className={inlineClass}>{children}</div>;
    if (slot.target === null) return null;
    return createPortal(children, slot.target);
  }

  return { useSlotState, Provider, Fill };
}

const header = createSlot('screen-bar screen-bar--inline');
const side = createSlot('app-side app-side--inline');

export const useHeaderSlotState = header.useSlotState;
export const HeaderSlotProvider = header.Provider;
/** The screen's bar, drawn in the shell's header pill. */
export const ScreenBar = header.Fill;

export const useSideSlotState = side.useSlotState;
export const SideSlotProvider = side.Provider;
/** What a screen shows in the side column of a wide window (boards Desktop*). */
export const Side = side.Fill;

/** True inside a desktop panel (components/DeskPanel.tsx): Back shows × there, as it closes it. */
export const InPanel = createContext(false);
