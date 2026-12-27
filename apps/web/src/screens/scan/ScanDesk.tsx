import { Suspense, useState, type ComponentProps, type ReactNode } from 'react';
import { partOnUse } from '../../app/lazy';
import { useWide } from '../../features/layout/wide';
import '../../styles/scan-desk.css';

// Fetched with this screen so the panel moves in with it.
const ReceiptPane = partOnUse(async () => ({
  default: (await import('./ReceiptPane')).ReceiptPane,
}));
// A failed fetch is tried again when the part draws.
ReceiptPane.preload().catch(() => undefined);

type PaneProps = ComponentProps<typeof ReceiptPane>;

/** The search over the items: what is typed, which of the found it is at, and that item. */
export interface ItemSearchState {
  typed: string;
  at: number;
  foundId: string | null;
}

const NO_SEARCH: ItemSearchState = { typed: '', at: 0, foundId: null };

/**
 * What a wide window adds to the scan's lists (boards ScanItemsDesk, ScanItemsDeskItem). On a
 * phone (or with `on` false) `desk` and `places` are undefined. `search` is what the search over the items starts with.
 */
export function useDesk(openId: string | null, on = true, search = NO_SEARCH) {
  const wide = useWide() && on;
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  const [pointedId, setHoverId] = useState<string | null>(null);
  const [searched, setSearched] = useState(search);
  const { foundId } = searched;
  // The item a search found is marked like one under the pointer, until an item opens.
  const hoverId = pointedId ?? (openId === null ? foundId : null);
  const [place, setPlace] = useState({ id: openId, at: 0 });
  // Another item opens on its first place.
  const placeAt = place.id === openId ? place.at : 0;
  return {
    wide,
    setPanel,
    hoverId,
    setHoverId,
    foundId,
    search: { ...searched, onSearch: setSearched },
    placeAt,
    desk: wide ? { panel, hoverId, onHover: setHoverId } : undefined,
    places: wide ? { at: placeAt, onAt: (at: number) => setPlace({ id: openId, at }) } : undefined,
  };
}

/** `head` sits over the list, so the item and the receipt line up with its first card. */
export function DeskFrame(props: {
  desk: ReturnType<typeof useDesk>;
  openId: string | null;
  pane: Pick<PaneProps, 'photos' | 'placements' | 'lines' | 'onLine' | 'onOpen'> | null;
  head?: ReactNode;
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
