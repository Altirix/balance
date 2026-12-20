import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { clampView, fitView, ZOOM_STEP } from '../../features/receipt-pictures/viewer';
import { usePanZoom } from '../receipt-pictures/useViewer';

/** Width of the picture in its own units, so a sharper drawing of the same page keeps the zoom. */
const ZOOM_UNITS = 1000;

interface Props {
  url: string;
  /** In pixels; only their ratio counts. */
  width: number;
  height: number;
  alt: string;
  /**
   * Drawn over the picture while zoomed in, such as a sharper drawing of a PDF page, given the
   * picture's box in the SVG's units.
   */
  sharper?: (box: { width: number; height: number }) => ReactNode;
}

/**
 * The page of the Photos sheet, zoomed in place: the wheel or a trackpad pinch, two fingers, a
 * double click or tap, or + and - zoom; a drag pans while zoomed. Fitted, a drag still swipes to
 * the next page (the sheet's), since a zoomed drag is marked as handled.
 */
export function ZoomPicture(props: Props) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const content = { width: ZOOM_UNITS, height: (ZOOM_UNITS * props.height) / props.width };
  const panZoom = usePanZoom(content, props.url, bodyRef);
  const { zoom, fit, toggle, fitted, pointers } = panZoom;
  const vb = clampView(panZoom.view ?? fitView(content), content);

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
      <svg
        viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={props.alt}
      >
        <image
          href={props.url}
          width={content.width}
          height={content.height}
          preserveAspectRatio="none"
        />
        {fitted ? null : props.sharper?.(content)}
      </svg>
    </div>
  );
}
