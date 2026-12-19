import { Suspense, useState, type ComponentProps, type ReactNode } from 'react';
import { partOnUse } from '../../app/lazy';
import { useWide } from '../../features/layout/wide';
import '../../styles/scan-desk.css';

// Wide windows only: the whole receipt beside the list, fetched with this screen so the panel
// moves in with it.
const ReceiptPane = partOnUse(async () => ({
  default: (await import('./ReceiptPane')).ReceiptPane,
}));
// A failed fetch is tried again when the part draws.
ReceiptPane.preload().catch(() => undefined);

type PaneProps = ComponentProps<typeof ReceiptPane>;

/**
 * What a wide window adds to the scan's lists (boards ScanItemsDesk, ScanItemsDeskItem): the
 * column the open item shows in, the item under the pointer, and which place of the open item
 * the photo pane shows. On a phone (or with `on` false) `desk` and `places` are undefined and
 * nothing changes.
 */
export function useDesk(openId: string | null, on = true) {
  const wide = useWide() && on;
  const [panel, setPanel] = useState<HTMLElement | null>(null);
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
  pane: Pick<PaneProps, 'photos' | 'placements' | 'lines' | 'onLine' | 'onOpen'> | null;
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
      {pane === null ? null : (
        <Suspense fallback={null}>
          <ReceiptPane
            {...pane}
            openId={openId}
            placeAt={desk.placeAt}
            hoverId={desk.hoverId}
            onHover={desk.setHoverId}
          />
        </Suspense>
      )}
    </div>
  );
}
