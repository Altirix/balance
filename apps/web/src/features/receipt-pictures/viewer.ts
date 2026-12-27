import {
  stackStrips,
  type NormBox,
  type OutlinePoint,
  type StripPlacement,
} from '@balance/receipt-reader';
import type { PeekPicture } from './peek';

// The viewer's view box (SVG, so zoom and pan need no style attribute) and joined view. Pure.

/** In content units. */
export interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

const MAX_ZOOM = 8;

export function fitView(content: { width: number; height: number }): ViewBox {
  return { x: 0, y: 0, w: content.width, h: content.height };
}

export function clampView(view: ViewBox, content: { width: number; height: number }): ViewBox {
  const scale = Math.min(1, Math.max(1 / MAX_ZOOM, view.w / content.width));
  const w = content.width * scale;
  const h = content.height * scale;
  const x = Math.min(Math.max(0, view.x), content.width - w);
  const y = Math.min(Math.max(0, view.y), content.height - h);
  return { x, y, w, h };
}

/** Above 1: closer, about `at` (content units; the centre when left out), which stays put. */
export function zoomView(
  view: ViewBox,
  content: { width: number; height: number },
  factor: number,
  at: { x: number; y: number } = { x: view.x + view.w / 2, y: view.y + view.h / 2 },
): ViewBox {
  if (!(factor > 0)) return view;
  const w = view.w / factor;
  const h = view.h / factor;
  const x = at.x - (at.x - view.x) / factor;
  const y = at.y - (at.y - view.y) / factor;
  return clampView({ x, y, w, h }, content);
}

/** Two zoom steps closer, at the start of a line (`box`), where its name is. */
export function viewAt(content: { width: number; height: number }, box: ViewBox): ViewBox {
  const w = content.width / ZOOM_STEP ** 2;
  const h = content.height / ZOOM_STEP ** 2;
  return clampView({ x: box.x - w / 20, y: box.y + (box.h - h) / 2, w, h }, content);
}

export function panView(
  view: ViewBox,
  content: { width: number; height: number },
  dx: number,
  dy: number,
): ViewBox {
  return clampView({ ...view, x: view.x + dx, y: view.y + dy }, content);
}

export const JOINED_WIDTH = 1000;
export const ZOOM_STEP = 1.5;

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

export interface JoinedStrip {
  page: number;
  picture: PeekPicture;
  y: number;
  height: number;
}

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
 * Each strip at the top the merge gave it, a later strip over the one before (no blending).
 * Strips with no placement go under the last one.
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

export interface ViewerProcessed {
  picture: PeekPicture;
  /** Where the paper was found on the original (pixels of `photoWidth` by `photoHeight`). */
  outline: readonly OutlinePoint[] | null;
  photoWidth: number;
  photoHeight: number;
  /** As core names them. Empty for a photo sent as it is. */
  steps: readonly string[];
}

export interface ViewerPhoto {
  key: string;
  /** Null where it is not at hand (a saved expense). */
  original: Blob | null;
  processed: ViewerProcessed | null;
  /** Makes the processed picture on demand (before reading). */
  make?: () => Promise<ViewerProcessed | null>;
}

export interface ViewerLine {
  key: string;
  name: string;
  page: number;
  box: NormBox;
  coupon?: NormBox;
}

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
