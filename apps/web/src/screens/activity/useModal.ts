import { useEffect, useRef, type KeyboardEvent, type RefObject } from 'react';

const FOCUSABLE =
  'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/** What a modal dialog needs to hand to its elements. */
export interface ModalFocus {
  /** Put on the dialog element. */
  rootRef: RefObject<HTMLDivElement | null>;
  /** Put on the safe button: focus starts there and goes back to the opener on close. */
  keepRef: RefObject<HTMLButtonElement | null>;
  /** Put on the dialog element. */
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
}

/**
 * Focus rules of the rollback dialogs: focus moves in, Tab stays inside, Escape keeps things as
 * they are (not while a save runs), and focus goes back to the opener on close.
 */
export function useModal(onCancel: () => void, busy: boolean): ModalFocus {
  const rootRef = useRef<HTMLDivElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    keepRef.current?.focus();
    return () => {
      if (opener !== null && opener.isConnected) opener.focus();
    };
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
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
