import { useContext, useEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import { SheetAsPage } from './SheetAsPage';
import { leaveSheet } from './sheet-leave';

const FOCUSABLE =
  'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/** Class on the root element while a modal is open: the page behind it does not scroll. */
const OPEN_CLASS = 'modal-open';

/** Modals open now: one can open over another (a picture full screen over its sheet). */
let openModals = 0;

/** What a modal dialog needs to hand to its elements. */
export interface ModalFocus<T extends HTMLElement> {
  /** Put on the dialog element. */
  rootRef: RefObject<HTMLDivElement | null>;
  /** Put on the element that takes focus first, such as the safe button. */
  keepRef: RefObject<T | null>;
  /** Put on the dialog element. */
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
}

/**
 * Focus rules of a modal dialog: focus moves in, Tab stays inside, Escape keeps things as they are
 * (not while a save runs), the page behind does not scroll, and focus goes back on close: to
 * `returnRef` when given, else to the element that had it when the dialog opened.
 */
export function useModal<T extends HTMLElement = HTMLButtonElement>(
  onCancel: () => void,
  busy: boolean,
  returnRef?: RefObject<HTMLElement | null>,
): ModalFocus<T> {
  const rootRef = useRef<HTMLDivElement>(null);
  const keepRef = useRef<T>(null);
  // A sheet drawn as a page (SheetAsPage) is part of the page: no focus rules.
  const asPage = useContext(SheetAsPage);

  useEffect(() => {
    if (asPage) return;
    const opener = document.activeElement as HTMLElement | null;
    const back = returnRef?.current ?? opener;
    const root = document.documentElement;
    const leave = leaveSheet(rootRef.current);
    openModals += 1;
    root.classList.add(OPEN_CLASS);
    keepRef.current?.focus({ preventScroll: true });
    return () => {
      openModals -= 1;
      if (openModals === 0) root.classList.remove(OPEN_CLASS);
      leave();
      if (back !== null && back.isConnected) back.focus();
    };
    // Runs once per open: the opener is the element focused at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per open, see above
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (asPage) return;
    if (event.key === 'Escape' && !busy) {
      event.stopPropagation();
      onCancel();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = [...(rootRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
    const first = items[0];
    const last = items[items.length - 1];
    if (first === undefined || last === undefined) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return { rootRef, keepRef, onKeyDown };
}
