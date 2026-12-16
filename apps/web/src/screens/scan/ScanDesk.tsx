import { lazy, Suspense, useState, type ComponentProps, type ReactNode } from 'react';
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
 * The columns of a wide window: the list, the open item, and the whole receipt when the scan
 * keeps its pictures. `head` (Assign items' people) sits over the list, so the item and the
 * receipt line up with the list's first card. On a phone it is just the head and the list.
 */
export function DeskFrame(props: {
  desk: ReturnType<typeof useDesk>;
  openId: string | null;
  pane: Pick<PaneProps, 'photos' | 'placements' | 'lines' | 'onLine'> | null;
  head?: ReactNode;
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
  const className = ['scan-desk'];
  if (openId !== null) className.push('scan-desk--item');
  if (pane !== null) className.push('scan-desk--pane');
  return (
    <div className={className.join(' ')}>
      {props.head === undefined ? null : <div className="scan-desk__head">{props.head}</div>}
      <div className="scan-desk__list">{props.children}</div>
      <div className="scan-desk__item" ref={desk.setPanel} hidden={openId === null} />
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
