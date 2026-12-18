import { useEffect, useRef } from 'react';
import { Outlet, useElementAt } from '../app/router';
import type { PanelLook, panelOf } from '../features/layout/panels';
import {
  HeaderSlotProvider,
  InPanel,
  useHeaderSlotState,
  type useSideSlotState,
} from './HeaderSlot';
import '../styles/desk-panel.css';

/**
 * The main area of a wide window when the screen opens as a panel: the screen it belongs to,
 * with the panel over it (`modal`) or beside it in place of the side column (`side`, `form`).
 */
export default function DeskWithPanel({
  panel,
  side,
}: {
  panel: NonNullable<ReturnType<typeof panelOf>>;
  side: ReturnType<typeof useSideSlotState>;
}) {
  const behind = useElementAt()(panel.behind);
  const modal = panel.look === 'modal';
  return (
    <>
      {modal ? <DeskPanel look="modal" /> : null}
      <div className={`app-desk app-desk--${panel.look}`} inert={modal}>
        <div className="app-desk__main">{behind}</div>
        {modal ? (
          <aside className="app-side" ref={side.setTarget} hidden={!side.claimed} />
        ) : (
          <DeskPanel look={panel.look} />
        )}
      </div>
    </>
  );
}

/**
 * A screen opened as a panel on a wide window (features/layout/panels.ts). The screen's bar goes
 * to the panel's own bar, where Back shows ×. A `modal` panel dims the page behind it: a click
 * there or Escape does what the screen's Back does, so a form keeps its own leave rules.
 */
function DeskPanel({ look }: { look: PanelLook }) {
  const bar = useHeaderSlotState();
  const panelRef = useRef<HTMLElement>(null);
  const close = () => panelRef.current?.querySelector<HTMLElement>('.screen-bar__back')?.click();
  const modal = look === 'modal';

  // Escape anywhere on the page closes the panel (both looks), unless a sheet opened over the
  // panel is there to take it.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"]:not(.desk-panel), [role="alertdialog"]')) return;
      event.preventDefault();
      panelRef.current?.querySelector<HTMLElement>('.screen-bar__back')?.click();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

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
