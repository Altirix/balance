import { useEffect, useRef } from 'react';
import { Outlet } from '../app/router';
import type { PanelLook } from '../features/layout/panels';
import { HeaderSlotProvider, InPanel, useHeaderSlotState } from './HeaderSlot';
import '../styles/desk-panel.css';

/**
 * A screen opened as a panel on a wide window (features/layout/panels.ts). The screen's bar goes
 * to the panel's own bar, where Back shows ×. A `modal` panel dims the page behind it: a click
 * there or Escape does what the screen's Back does, so a form keeps its own leave rules.
 */
export default function DeskPanel({ look }: { look: PanelLook }) {
  const bar = useHeaderSlotState();
  const panelRef = useRef<HTMLElement>(null);
  const close = () => panelRef.current?.querySelector<HTMLElement>('.screen-bar__back')?.click();
  const modal = look === 'modal';

  // Escape anywhere on the page, unless a sheet opened over the panel is there to take it.
  useEffect(() => {
    if (!modal) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"]:not(.desk-panel), [role="alertdialog"]')) return;
      event.preventDefault();
      panelRef.current?.querySelector<HTMLElement>('.screen-bar__back')?.click();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [modal]);

  return (
    <HeaderSlotProvider slot={bar.slot}>
      <InPanel.Provider value>
        {modal ? <div className="desk-panel__scrim" aria-hidden="true" onClick={close} /> : null}
        <section
          ref={panelRef}
          className={`desk-panel desk-panel--${look}`}
          role={modal ? 'dialog' : undefined}
          aria-modal={modal ? true : undefined}
          aria-labelledby={modal ? 'screen-title' : undefined}
        >
          <div className="desk-panel__bar screen-bar" ref={bar.setTarget} />
          <Outlet />
        </section>
      </InPanel.Provider>
    </HeaderSlotProvider>
  );
}
