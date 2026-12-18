import { useEffect, useRef } from 'react';
import { Outlet, useElementAt } from '../app/router';
import type { PanelLook, panelOf } from '../features/layout/panels';
import { HeaderSlotProvider, InPanel, useHeaderSlotState } from './HeaderSlot';
import '../styles/desk-panel.css';

/**
 * The main area of a wide window when the screen opens as a panel: the screen it belongs to, with
 * the panel beside it in place of the side column (`side`), or in a wider column that narrows it
 * (`form`).
 */
export default function DeskWithPanel({
  panel,
}: {
  panel: NonNullable<ReturnType<typeof panelOf>>;
}) {
  const behind = useElementAt()(panel.behind);
  return (
    <div className={`app-desk app-desk--${panel.look}`}>
      <div className="app-desk__main">{behind}</div>
      <DeskPanel look={panel.look} />
    </div>
  );
}

/**
 * A screen opened as a panel on a wide window (features/layout/panels.ts). The screen's bar goes
 * to the panel's own bar, where Back shows ×. Escape does what the screen's Back does, so a form
 * keeps its own leave rules.
 */
function DeskPanel({ look }: { look: PanelLook }) {
  const bar = useHeaderSlotState();
  const panelRef = useRef<HTMLElement>(null);

  // Escape anywhere on the page closes the panel (both looks), unless a sheet opened over the
  // panel is there to take it.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      event.preventDefault();
      panelRef.current?.querySelector<HTMLElement>('.screen-bar__back')?.click();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <HeaderSlotProvider slot={bar.slot}>
      <InPanel.Provider value>
        <section ref={panelRef} className={`desk-panel desk-panel--${look}`}>
          <div className="desk-panel__bar screen-bar" ref={bar.setTarget} />
          <Outlet />
        </section>
      </InPanel.Provider>
    </HeaderSlotProvider>
  );
}
