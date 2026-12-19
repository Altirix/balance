/*
 * Geometry of the text boxes of the device reader (D33, 02 Architecture 13): rotated
 * rectangles, their convex hull fit, the DB unclip rule, and the axis aligned box the layout
 * reader takes. Pure.
 */
import { at } from '@balance/core';
import type { OcrBox } from '../text/types';

/** A rotated rectangle: centre, size along its own axes, angle of the width axis in radians. */
export interface RotatedBox {
  readonly cx: number;
  readonly cy: number;
  readonly width: number;
  readonly height: number;
  readonly angle: number;
}

/** A point in pixels. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

function cross(o: Point, a: Point, b: Point): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/** Convex hull, counter clockwise (monotone chain). */
export function convexHull(points: readonly Point[]): Point[] {
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length <= 2) return p;
  const lower: Point[] = [];
  for (const q of p) {
    while (
      lower.length >= 2 &&
      cross(at(lower, lower.length - 2), at(lower, lower.length - 1), q) <= 0
    )
      lower.pop();
    lower.push(q);
  }
  const upper: Point[] = [];
  for (let i = p.length - 1; i >= 0; i -= 1) {
    const q = at(p, i);
    while (
      upper.length >= 2 &&
      cross(at(upper, upper.length - 2), at(upper, upper.length - 1), q) <= 0
    )
      upper.pop();
    upper.push(q);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * The smallest rectangle around the points (one side on a hull edge). The width axis is the one
 * nearer to the horizontal, so the angle is within plus or minus 45 degrees.
 */
export function minAreaRect(points: readonly Point[]): RotatedBox {
  const hull = convexHull(points);
  let best: RotatedBox | null = null;
  let bestArea = Infinity;
  const n = hull.length;
  for (let i = 0; i < Math.max(1, n); i += 1) {
    const a = at(hull, i);
    const b = at(hull, (i + 1) % n);
    let ux = b.x - a.x;
    let uy = b.y - a.y;
    const len = Math.hypot(ux, uy);
    if (len === 0) {
      ux = 1;
      uy = 0;
    } else {
      ux /= len;
      uy /= len;
    }
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const q of hull) {
      const u = q.x * ux + q.y * uy;
      const v = -q.x * uy + q.y * ux;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    const area = (maxU - minU) * (maxV - minV);
    if (area < bestArea) {
      bestArea = area;
      const mu = (minU + maxU) / 2;
      const mv = (minV + maxV) / 2;
      best = {
        cx: mu * ux - mv * uy,
        cy: mu * uy + mv * ux,
        width: maxU - minU,
        height: maxV - minV,
        angle: Math.atan2(uy, ux),
      };
    }
  }
  return normaliseAngle(best ?? { cx: 0, cy: 0, width: 0, height: 0, angle: 0 });
}

/** The same rectangle with the angle of its width axis within plus or minus 45 degrees. */
export function normaliseAngle(box: RotatedBox): RotatedBox {
  let { width, height, angle } = box;
  // Fold to (-90, 90].
  while (angle > Math.PI / 2) angle -= Math.PI;
  while (angle <= -Math.PI / 2) angle += Math.PI;
  if (angle > Math.PI / 4) {
    angle -= Math.PI / 2;
    [width, height] = [height, width];
  } else if (angle < -Math.PI / 4) {
    angle += Math.PI / 2;
    [width, height] = [height, width];
  }
  return { cx: box.cx, cy: box.cy, width, height, angle };
}

/** The DB unclip rule on a rectangle: each side moves out by area times ratio over perimeter. */
export function unclipBox(box: RotatedBox, ratio: number): RotatedBox {
  const perimeter = 2 * (box.width + box.height);
  if (perimeter === 0) return box;
  const d = (box.width * box.height * ratio) / perimeter;
  return { ...box, width: box.width + 2 * d, height: box.height + 2 * d };
}

/** Corners of a rotated rectangle: top left, top right, bottom right, bottom left. */
export function boxCorners(box: RotatedBox): [Point, Point, Point, Point] {
  const ux = Math.cos(box.angle);
  const uy = Math.sin(box.angle);
  const hw = box.width / 2;
  const hh = box.height / 2;
  const corner = (su: number, sv: number): Point => ({
    x: box.cx + su * hw * ux - sv * hh * uy,
    y: box.cy + su * hw * uy + sv * hh * ux,
  });
  return [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
}

/** The box after a scale of x and y (the map of the detector to the picture). */
export function scaleBox(box: RotatedBox, sx: number, sy: number): RotatedBox {
  const scaled = (p: Point): Point => ({ x: p.x * sx, y: p.y * sy });
  const [c0, c1, , c3] = boxCorners(box);
  const [p0, p1, p3] = [scaled(c0), scaled(c1), scaled(c3)];
  return normaliseAngle({
    cx: box.cx * sx,
    cy: box.cy * sy,
    width: Math.hypot(p1.x - p0.x, p1.y - p0.y),
    height: Math.hypot(p3.x - p0.x, p3.y - p0.y),
    angle: Math.atan2(p1.y - p0.y, p1.x - p0.x),
  });
}

/** Axis aligned box around a rotated one. */
export function axisBox(box: RotatedBox): OcrBox {
  const c = boxCorners(box);
  return {
    x0: Math.min(...c.map((p) => p.x)),
    y0: Math.min(...c.map((p) => p.y)),
    x1: Math.max(...c.map((p) => p.x)),
    y1: Math.max(...c.map((p) => p.y)),
  };
}
