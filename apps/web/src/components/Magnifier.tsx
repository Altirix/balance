import { useId, useState, type PointerEvent, type ReactNode } from 'react';
import '../styles/magnifier.css';

/*
 * A magnifying glass for a picture drawn in SVG: the receipt beside the scanned items, a page of
 * an attached PDF. With a mouse over the picture, a rounded lens follows the pointer and shows
 * the picture under it `MAGNIFIER_ZOOM` times larger. Over a read line, the lens fits the whole
 * line instead, so its name and price are read together. Touch keeps the plain picture: it
 * scrolls. All of it is SVG attributes, so it needs no inline styles (CSP).
 */

/** How much the lens magnifies, when a whole line does not need less to fit. */
export const MAGNIFIER_ZOOM = 2.5;

/** Size of the free lens on screen, in CSS pixels. */
const LENS_PX = { width: 240, height: 150, radius: 16 };

/** Room around a line in the lens, in CSS pixels. */
const LINE_PAD_PX = 8;

/** A box in the picture's own units. */
export interface MagnifierBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where the lens sits, in picture units, and how it maps the picture into it. */
export interface Lens {
  box: MagnifierBox;
  radius: number;
  /** SVG transform of the copy of the picture inside the lens. */
  transform: string;
}

/**
 * The lens for a pointer at `at` (picture units), on the part of the picture shown (`view`)
 * drawn at `perPx` picture units per CSS pixel. On a line: the whole line, magnified as much as
 * fits the view's width (at most `MAGNIFIER_ZOOM` over the view), kept inside the view.
 * Elsewhere: a free lens centred on the pointer, with the point under the pointer kept in place.
 */
export function lensOf(
  at: { x: number; y: number },
  lines: readonly MagnifierBox[],
  view: MagnifierBox,
  perPx: number,
): Lens {
  const radius = LENS_PX.radius * perPx;
  const line = lines.find(
    (b) => at.x >= b.x && at.x <= b.x + b.w && at.y >= b.y && at.y <= b.y + b.h,
  );
  if (line !== undefined) {
    const pad = LINE_PAD_PX * perPx;
    const zoom = Math.min(MAGNIFIER_ZOOM, (view.w - 2 * pad) / line.w);
    const w = line.w * zoom + 2 * pad;
    const h = line.h * zoom + 2 * pad;
    const cx = line.x + line.w / 2;
    const cy = line.y + line.h / 2;
    const x = Math.min(Math.max(cx - w / 2, view.x), Math.max(view.x + view.w - w, view.x));
    const y = cy - h / 2;
    const lx = x + w / 2;
    return {
      box: { x, y, w, h },
      radius,
      transform: `translate(${lx} ${cy}) scale(${zoom}) translate(${-cx} ${-cy})`,
    };
  }
  const w = LENS_PX.width * perPx;
  const h = LENS_PX.height * perPx;
  return {
    box: { x: at.x - w / 2, y: at.y - h / 2, w, h },
    radius,
    transform: `translate(${at.x} ${at.y}) scale(${MAGNIFIER_ZOOM}) translate(${-at.x} ${-at.y})`,
  };
}

interface MagnifierProps {
  /** Size of the picture in its own units. */
  width: number;
  height: number;
  /** The part of the picture shown, for a viewer that pans and zooms. Default: all of it. */
  view?: MagnifierBox;
  className?: string;
  label: string;
  /** Read lines, in picture units: over one, the lens shows the whole line. */
  lines?: readonly MagnifierBox[];
  /** Drawn over the picture and not magnified, such as clickable line outlines. */
  overlay?: ReactNode;
  /** The picture, as SVG content. */
  children: ReactNode;
}

/** The picture with a magnifying glass under the mouse (see above). */
export function Magnifier(props: MagnifierProps) {
  const view = props.view ?? { x: 0, y: 0, w: props.width, h: props.height };
  const [lens, setLens] = useState<Lens | null>(null);
  const id = `magnifier-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const follow = (event: PointerEvent<SVGSVGElement>) => {
    if (event.pointerType !== 'mouse') return;
    // A drag with a button down pans the viewer: no lens over it.
    if (event.buttons !== 0) return setLens(null);
    const point = pointerAt(event, view);
    if (point !== null) setLens(lensOf(point.at, props.lines ?? [], point.room, point.perPx));
  };
  return (
    <svg
      className={`magnifier${props.className === undefined ? '' : ` ${props.className}`}`}
      viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
      role="group"
      aria-label={props.label}
      onPointerMove={follow}
      onPointerLeave={() => setLens(null)}
    >
      <g id={`${id}-picture`}>{props.children}</g>
      {props.overlay}
      {lens === null ? null : (
        <g className="magnifier__lens" data-testid="magnifier-lens" aria-hidden="true">
          <clipPath id={`${id}-clip`}>
            <rect {...rectOf(lens)} />
          </clipPath>
          <rect className="magnifier__back" {...rectOf(lens)} />
          <g clipPath={`url(#${id}-clip)`}>
            <use href={`#${id}-picture`} transform={lens.transform} />
          </g>
          <rect className="magnifier__rim" {...rectOf(lens)} />
        </g>
      )}
    </svg>
  );
}

/**
 * The pointer in picture units, picture units per CSS pixel, and the room the lens may use (the
 * SVG's whole box in picture units). Through the SVG's screen matrix,
 * so a picture letterboxed in a fixed box (`preserveAspectRatio` meet, as in the full-screen
 * view) maps right; from the bounding box where there is no matrix (test DOM).
 */
function pointerAt(
  event: PointerEvent<SVGSVGElement>,
  view: MagnifierBox,
): { at: { x: number; y: number }; perPx: number; room: MagnifierBox } | null {
  const svg = event.currentTarget;
  const box = svg.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) return null;
  const matrix = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null;
  if (matrix !== null && matrix.a !== 0) {
    const back = matrix.inverse();
    const map = (x: number, y: number) => new DOMPoint(x, y).matrixTransform(back);
    const at = map(event.clientX, event.clientY);
    // The whole SVG box in picture units: with letterboxing it is wider (or taller) than the
    // view, and a whole line may use that room.
    const from = map(box.left, box.top);
    const to = map(box.right, box.bottom);
    const room = { x: from.x, y: from.y, w: to.x - from.x, h: to.y - from.y };
    return { at: { x: at.x, y: at.y }, perPx: 1 / matrix.a, room };
  }
  return {
    room: view,
    at: {
      x: view.x + ((event.clientX - box.left) / box.width) * view.w,
      y: view.y + ((event.clientY - box.top) / box.height) * view.h,
    },
    perPx: view.w / box.width,
  };
}

function rectOf({ box, radius }: Lens) {
  return { x: box.x, y: box.y, width: box.w, height: box.h, rx: radius, ry: radius };
}
