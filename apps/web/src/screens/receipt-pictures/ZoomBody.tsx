import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import {
  clampView,
  fitView,
  ZOOM_STEP,
  type ViewBox,
} from '../../features/receipt-pictures/viewer';
import { usePanZoom } from './useViewer';

/**
 * The page of a Photos sheet, zoomed in place: the wheel or a trackpad pinch, two fingers, a
 * double click or tap, or + and - zoom; a drag pans while zoomed. Fitted, a drag still swipes
 * to the next page (the sheet's), since a zoomed drag is marked as handled. `children` draws
 * the SVG for the part in view.
 */
export function ZoomBody(props: {
  /** In the picture's own units. */
  content: { width: number; height: number };
  /** Names what shows: a new one starts fitted, or at `start`. */
  viewKey: string;
  start?: ViewBox | undefined;
  children: (view: ViewBox, zoomed: boolean) => ReactNode;
}) {
  const { content } = props;
  const bodyRef = useRef<HTMLDivElement>(null);
  const panZoom = usePanZoom(content, props.viewKey, bodyRef, props.start);
  const { zoom, fit, toggle, fitted, pointers } = panZoom;
  const vb = clampView(panZoom.view ?? props.start ?? fitView(content), content);

  const keys: Record<string, () => void> = {
    '+': () => zoom(ZOOM_STEP),
    '=': () => zoom(ZOOM_STEP),
    '-': () => zoom(1 / ZOOM_STEP),
    '0': fit,
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const action = keys[event.key];
    if (action === undefined) return;
    event.preventDefault();
    action();
  };

  return (
    <div
      ref={bodyRef}
      className="photos-sheet__zoom"
      data-zoomed={!fitted}
      data-testid="photo-zoom"
      tabIndex={0}
      {...pointers}
      onPointerUp={(event) => {
        pointers.onPointerUp(event);
        // A drag across a zoomed page pans it; it does not turn the page.
        if (!fitted) event.preventDefault();
      }}
      onPointerCancel={pointers.onPointerUp}
      onDoubleClick={(event) => toggle({ x: event.clientX, y: event.clientY })}
      onKeyDown={onKeyDown}
    >
      {props.children(vb, !fitted)}
    </div>
  );
}
