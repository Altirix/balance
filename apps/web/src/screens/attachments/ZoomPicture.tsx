import type { ReactNode } from 'react';
import { ZoomBody } from '../receipt-pictures/ZoomBody';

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

/** A photo or PDF page of a Photos sheet, zoomed in place (ZoomBody). */
export function ZoomPicture(props: Props) {
  const content = { width: ZOOM_UNITS, height: (ZOOM_UNITS * props.height) / props.width };
  return (
    <ZoomBody content={content} viewKey={props.url}>
      {(vb, zoomed) => (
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
          {zoomed ? props.sharper?.(content) : null}
        </svg>
      )}
    </ZoomBody>
  );
}
