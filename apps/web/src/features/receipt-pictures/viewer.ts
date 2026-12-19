import {
  stackStrips,
  type NormBox,
  type OutlinePoint,
  type StripPlacement,
} from '@balance/receipt-reader';
import type { PeekPicture } from './peek';

/*
 * The geometry of the receipt viewer (02 Architecture 13.5): the part of the picture in view (an
 * SVG view box, so zoom and pan need no style attribute), and the joined view of the processed
 * strips. Pure.
 */

/** The part of the content in view, in content units. */
export interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Closest zoom: the whole content. Farthest: this many times larger. */
const MAX_ZOOM = 8;

/** The whole content in view. */
export function fitView(content: { width: number; height: number }): ViewBox {
  return { x: 0, y: 0, w: content.width, h: content.height };
}

/** The view kept inside the content and between the whole content and `MAX_ZOOM`. */
export function clampView(view: ViewBox, content: { width: number; height: number }): ViewBox {
  const scale = Math.min(1, Math.max(1 / MAX_ZOOM, view.w / content.width));
  const w = content.width * scale;
  const h = content.height * scale;
  const x = Math.min(Math.max(0, view.x), content.width - w);
  const y = Math.min(Math.max(0, view.y), content.height - h);
  return { x, y, w, h };
}

/** The view zoomed by `factor` (above 1: closer) about its centre. */
export function zoomView(
  view: ViewBox,
  content: { width: number; height: number },
  factor: number,
): ViewBox {
  if (!(factor > 0)) return view;
  const cx = view.x + view.w / 2;
  const cy = view.y + view.h / 2;
  const w = view.w / factor;
  const h = view.h / factor;
  return clampView({ x: cx - w / 2, y: cy - h / 2, w, h }, content);
}

/** The view moved by `dx`, `dy` content units. */
export function panView(
  view: ViewBox,
  content: { width: number; height: number },
  dx: number,
  dy: number,
): ViewBox {
  return clampView({ ...view, x: view.x + dx, y: view.y + dy }, content);
}

/** Width of every strip in the joined view, in SVG units. */
export const JOINED_WIDTH = 1000;

/** Zoom factor of one step of the buttons and keys, and of one wheel step. */
export const ZOOM_STEP = 1.5;
export const WHEEL_ZOOM_STEP = 1.25;

/** A normalised box as a rectangle on an area of `width` by `height` units that starts at `top`. */
export function boxRect(
  box: NormBox,
  width: number,
  height: number,
  top = 0,
): { x: number; y: number; w: number; h: number } {
  return {
    x: box.x0 * width,
    y: top + box.y0 * height,
    w: (box.x1 - box.x0) * width,
    h: (box.y1 - box.y0) * height,
  };
}

/** One strip of the joined view, in units where every strip is `JOINED_WIDTH` wide. */
export interface JoinedStrip {
  page: number;
  picture: PeekPicture;
  y: number;
  height: number;
}

/**
 * The joined view of the photos: the processed picture of each that is made, laid out down the
 * receipt by `joinedLayout`. `processedOf` says what is made of a photo: null for nothing to show,
 * 'loading' while it is made.
 */
export function joinedOf(
  photos: readonly ViewerPhoto[],
  processedOf: (photo: ViewerPhoto) => ViewerProcessed | null | 'loading',
  placements: readonly StripPlacement[] | null,
): { strips: JoinedStrip[]; height: number } {
  const strips = photos.map((p, page) => {
    const done = processedOf(p);
    return done === null || done === 'loading'
      ? null
      : { page, picture: done.picture, aspect: done.picture.height / done.picture.width };
  });
  return joinedLayout(strips, placements);
}

/**
 * The joined view of the processed strips: each strip `JOINED_WIDTH` units wide, at the top the merge gave
 * it (in strip widths), drawn in receipt order, a later strip over the one before (no blending).
 * Strips with no placement go under the last one. With no placements at all they are stacked in
 * list order.
 */
export function joinedLayout(
  strips: readonly ({ page: number; picture: PeekPicture; aspect: number } | null)[],
  placements: readonly StripPlacement[] | null,
): { strips: JoinedStrip[]; height: number } {
  const known = strips.filter(
    (s): s is { page: number; picture: PeekPicture; aspect: number } => s !== null && s.aspect > 0,
  );
  const placed = (placements ?? []).filter((p) => known.some((s) => s.page === p.page));
  const rest = known.filter((s) => !placed.some((p) => p.page === s.page));
  const bottom = placed.reduce((m, p) => {
    const s = known.find((k) => k.page === p.page);
    return Math.max(m, p.top + (s?.aspect ?? 0));
  }, 0);
  const extra = stackStrips(rest).map((p) => ({ ...p, top: p.top + bottom }));
  const order = [...placed, ...extra];
  const top0 = order.length === 0 ? 0 : Math.min(...order.map((p) => p.top));
  const out: JoinedStrip[] = [];
  for (const p of order) {
    const s = known.find((k) => k.page === p.page);
    if (s === undefined) continue;
    out.push({
      page: s.page,
      picture: s.picture,
      y: (p.top - top0) * JOINED_WIDTH,
      height: s.aspect * JOINED_WIDTH,
    });
  }
  const height = out.reduce((m, s) => Math.max(m, s.y + s.height), 0);
  return { strips: out, height };
}

/** A processed picture with what the viewer shows beside it. */
export interface ViewerProcessed {
  picture: PeekPicture;
  /** Where the paper was found on the original (pixels of `photoWidth` by `photoHeight`). */
  outline: readonly OutlinePoint[] | null;
  photoWidth: number;
  photoHeight: number;
  /** The preparation steps, as core names them. Empty for a photo sent as it is. */
  steps: readonly string[];
}

/** One photo of the viewer. */
export interface ViewerPhoto {
  key: string;
  /** The original photo, or null where it is not at hand (a saved expense). */
  original: Blob | null;
  /** The processed picture when it is known. */
  processed: ViewerProcessed | null;
  /** Makes the processed picture on demand (before reading). */
  make?: () => Promise<ViewerProcessed | null>;
}

/** One line the reader found, on the photo `page`. */
export interface ViewerLine {
  key: string;
  name: string;
  page: number;
  box: NormBox;
  coupon?: NormBox;
}

/** A processed picture of the scan for the viewer. */
export function viewerProcessed(prepared: {
  image: Blob;
  width: number;
  height: number;
  outline: readonly OutlinePoint[] | null;
  photoWidth: number;
  photoHeight: number;
  steps: readonly string[];
}): ViewerProcessed {
  return {
    picture: { image: prepared.image, width: prepared.width, height: prepared.height },
    outline: prepared.outline,
    photoWidth: prepared.photoWidth,
    photoHeight: prepared.photoHeight,
    steps: prepared.steps,
  };
}
