// eslint-disable-next-line no-restricted-imports -- the lens is view state of one pointer, kept for no other screen; the effect adds a non-passive touchmove listener (outside React) so a held finger does not scroll the page
import { useEffect, useId, useRef, useState, type PointerEvent, type ReactNode } from 'react';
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

/** The free lens under a finger: larger, so it shows round a thumb, at most this wide. */
const TOUCH_LENS_PX = { width: 340, height: 170 };

/** Space between the finger and the bottom of its lens, in CSS pixels (a thumb's reach). */
const THUMB_GAP_PX = 64;

/** How long a finger rests, in ms, before the lens shows (a quick swipe still turns or pans). */
export const TOUCH_HOLD_MS = 300;

/** How far a finger may move, in CSS pixels, while it waits for the lens. */
const TOUCH_SLOP_PX = 10;

/**
 * The lens for a pointer at `at` (picture units), with `room` the part of the picture the lens
 * may use, drawn at `perPx` picture units per CSS pixel. On a line: the whole line, magnified as
 * much as fits the room's width (at most `MAGNIFIER_ZOOM`), kept inside the room. Elsewhere: a
 * free lens around the pointer. A mouse's lens sits on the pointer, the point under it kept in
 * place; a finger's lens is larger and sits above the finger, clear of the thumb.
 */
export function lensOf(
  at: { x: number; y: number },
  lines: readonly MagnifierBox[],
  room: MagnifierBox,
  perPx: number,
  finger = false,
): Lens {
  const radius = LENS_PX.radius * perPx;
  const line = lines.find(
    (b) => at.x >= b.x && at.x <= b.x + b.w && at.y >= b.y && at.y <= b.y + b.h,
  );
  // The picture point shown at the lens centre, the zoom and the lens box.
  let centre = at;
  let zoom = MAGNIFIER_ZOOM;
  let box: MagnifierBox;
  if (line !== undefined) {
    const pad = LINE_PAD_PX * perPx;
    zoom = Math.min(MAGNIFIER_ZOOM, (room.w - 2 * pad) / line.w);
    const w = line.w * zoom + 2 * pad;
    const h = line.h * zoom + 2 * pad;
    centre = { x: line.x + line.w / 2, y: line.y + line.h / 2 };
    const x = Math.min(Math.max(centre.x - w / 2, room.x), Math.max(room.x + room.w - w, room.x));
    box = { x, y: centre.y - h / 2, w, h };
  } else {
    const size = finger ? TOUCH_LENS_PX : LENS_PX;
    const w = Math.min(size.width * perPx, room.w);
    const h = size.height * perPx;
    const x = finger
      ? Math.min(Math.max(at.x - w / 2, room.x), Math.max(room.x + room.w - w, room.x))
      : at.x - w / 2;
    box = { x, y: at.y - h / 2, w, h };
  }
  if (finger) {
    // Above the finger, or as high as the room allows.
    const top = at.y - THUMB_GAP_PX * perPx - box.h;
    box = { ...box, y: Math.max(top, room.y) };
  }
  // A free lens shows the pointed point straight above (finger) or under (mouse) the pointer; a
  // line lens centres its line.
  const lx = line === undefined ? at.x : box.x + box.w / 2;
  const ly = line === undefined && !finger ? at.y : box.y + box.h / 2;
  return {
    box,
    radius,
    transform: `translate(${lx} ${ly}) scale(${zoom}) translate(${-centre.x} ${-centre.y})`,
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
  testId?: string;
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
  const svgRef = useRef<SVGSVGElement>(null);
  // The last touch was a hold: the click that follows it is not a tap.
  const held = useRef(false);
  // A finger: where it went down, the timer of the hold, and whether its lens shows.
  const touch = useRef<{ x: number; y: number; timer: number; held: boolean } | null>(null);
  const place = (clientX: number, clientY: number, finger: boolean) => {
    const svg = svgRef.current;
    const point = svg === null ? null : pointerAt(svg, clientX, clientY, view);
    if (point !== null)
      setLens(lensOf(point.at, props.lines ?? [], point.room, point.perPx, finger));
  };
  const drop = () => {
    if (touch.current !== null) window.clearTimeout(touch.current.timer);
    touch.current = null;
    setLens(null);
  };
  // While a finger's lens shows, the page must not scroll under it.
  useEffect(() => {
    const svg = svgRef.current;
    if (svg === null) return;
    const hold = (event: TouchEvent) => {
      if (touch.current?.held === true) event.preventDefault();
    };
    svg.addEventListener('touchmove', hold, { passive: false });
    return () => svg.removeEventListener('touchmove', hold);
  }, []);
  useEffect(() => drop, []);

  const onPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if (event.pointerType === 'mouse') return;
    drop();
    const { clientX: x, clientY: y } = event;
    const timer = window.setTimeout(() => {
      if (touch.current === null) return;
      touch.current.held = true;
      place(touch.current.x, touch.current.y, true);
    }, TOUCH_HOLD_MS);
    touch.current = { x, y, timer, held: false };
  };
  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (event.pointerType === 'mouse') {
      // A drag with a button down pans the viewer: no lens over it.
      if (event.buttons !== 0) return setLens(null);
      return place(event.clientX, event.clientY, false);
    }
    const now = touch.current;
    if (now === null) return;
    if (now.held) {
      // The lens follows the finger; the viewer under it does not pan.
      event.stopPropagation();
      place(event.clientX, event.clientY, true);
    } else if (Math.hypot(event.clientX - now.x, event.clientY - now.y) > TOUCH_SLOP_PX) {
      // A swipe or a pan, not a hold.
      drop();
    } else {
      touch.current = { ...now, x: event.clientX, y: event.clientY };
    }
  };
  const onPointerUp = (event: PointerEvent<SVGSVGElement>) => {
    if (event.pointerType === 'mouse') return;
    // A hold is not a swipe or a tap: the sheet reads this and does not turn or enlarge.
    held.current = touch.current?.held === true;
    if (held.current) event.preventDefault();
    drop();
  };
  return (
    <svg
      className={`magnifier${props.className === undefined ? '' : ` ${props.className}`}`}
      viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
      role="group"
      aria-label={props.label}
      data-testid={props.testId}
      ref={svgRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={drop}
      onPointerLeave={(event) => {
        if (event.pointerType === 'mouse') setLens(null);
      }}
      onClickCapture={(event) => {
        if (held.current) event.preventDefault();
        held.current = false;
      }}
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
  svg: SVGSVGElement,
  clientX: number,
  clientY: number,
  view: MagnifierBox,
): { at: { x: number; y: number }; perPx: number; room: MagnifierBox } | null {
  const box = svg.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) return null;
  const matrix = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null;
  if (matrix !== null && matrix.a !== 0) {
    const back = matrix.inverse();
    const map = (x: number, y: number) => new DOMPoint(x, y).matrixTransform(back);
    const at = map(clientX, clientY);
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
      x: view.x + ((clientX - box.left) / box.width) * view.w,
      y: view.y + ((clientY - box.top) / box.height) * view.h,
    },
    perPx: view.w / box.width,
  };
}

function rectOf({ box, radius }: Lens) {
  return { x: box.x, y: box.y, width: box.w, height: box.h, rx: radius, ry: radius };
}
