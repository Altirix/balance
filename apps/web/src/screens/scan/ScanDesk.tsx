import { lazy, Suspense, useState, type ComponentProps, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useWide } from '../../features/layout/wide';
import '../../styles/scan-desk.css';

// Wide windows only: the whole receipt beside the list loads with the first wide view.
const ReceiptPane = lazy(() => import('./ReceiptPane'));

type PaneProps = ComponentProps<typeof ReceiptPane>;

/**
 * What a wide window adds to the scan's lists (boards ScanItemsDesk, ScanItemsDeskItem): the
 * column the open item shows in, the item under the pointer, and which place of the open item
 * the photo pane shows. On a phone (or with `on` false) `desk` and `places` are undefined and
 * nothing changes.
 */
export function useDesk(openId: string | null, on = true, slot?: HTMLElement | null) {
  const wide = useWide() && on;
  const [own, setPanel] = useState<HTMLElement | null>(null);
  // A scan's form gives its own column for the open item (FormDesk).
  const panel = slot === undefined ? own : slot;
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [place, setPlace] = useState({ id: openId, at: 0 });
  // Another item opens on its first place.
  const placeAt = place.id === openId ? place.at : 0;
  return {
    wide,
    setPanel,
    hoverId,
    setHoverId,
    placeAt,
    desk: wide ? { panel, hoverId, onHover: setHoverId } : undefined,
    places: wide ? { at: placeAt, onAt: (at: number) => setPlace({ id: openId, at }) } : undefined,
  };
}

/**
 * The columns of a wide window: the whole receipt when the scan keeps its pictures, the list,
 * and the open item. `head` (Assign items' people) sits over the list, so the item and the
 * receipt line up with the list's first card. On a phone it is just the head and the list.
 */
export function DeskFrame(props: {
  desk: ReturnType<typeof useDesk>;
  openId: string | null;
  pane: PaneOf | null;
  head?: ReactNode;
  /** What needs a look beside the list (the scan's total check), over the open item. */
  side?: ReactNode;
  children: ReactNode;
}) {
  const { desk, openId, pane } = props;
  if (!desk.wide) {
    return (
      <>
        {props.head}
        {props.children}
      </>
    );
  }
  return (
    <div className="scan-desk">
      <div className="scan-desk__head">{props.head}</div>
      <div className="scan-desk__list">{props.children}</div>
      <div className="scan-desk__side">
        {props.side}
        <div className="scan-desk__item" ref={desk.setPanel} hidden={openId === null} />
      </div>
      <DeskPane desk={desk} openId={openId} pane={pane} />
    </div>
  );
}

type PaneOf = Pick<PaneProps, 'photos' | 'placements' | 'lines' | 'onLine' | 'onOpen'>;

/** The whole receipt on the left, with the open item's place lit and the line under the pointer. */
function DeskPane(props: {
  desk: ReturnType<typeof useDesk>;
  openId: string | null;
  pane: PaneOf | null;
}) {
  const { desk, pane } = props;
  if (pane === null) return null;
  return (
    <Suspense fallback={null}>
      <ReceiptPane
        {...pane}
        openId={props.openId}
        placeAt={desk.placeAt}
        hoverId={desk.hoverId}
        onHover={desk.setHoverId}
      />
    </Suspense>
  );
}

/** The receipt of a scan's form, drawn into the FormDesk's left column. */
export function SlotPane(props: {
  slot: HTMLElement | null;
  desk: ReturnType<typeof useDesk>;
  openId: string | null;
  pane: PaneOf | null;
}) {
  if (props.slot === null) return null;
  return createPortal(<DeskPane {...props} />, props.slot);
}
