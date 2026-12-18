import { describe, expect, it } from 'vitest';
import { MAGNIFIER_ZOOM, lensOf } from '../src/components/Magnifier';

/*
 * The magnifying glass (components/Magnifier.tsx): a free lens around the pointer, or the whole
 * read line under it, inside the part of the picture shown.
 */

const view = { x: 0, y: 0, w: 1000, h: 3000 };
const line = { x: 100, y: 500, w: 800, h: 40 };

/** Where the lens puts a picture point: the transform is translate, scale, translate. */
function mapped(transform: string, p: { x: number; y: number }) {
  const n = [...transform.matchAll(/-?[\d.]+(?:e-?\d+)?/g)].map((m) => Number(m[0]));
  const [tx, ty, s, ux, uy] = n as [number, number, number, number, number];
  return { x: tx + s * (p.x + ux), y: ty + s * (p.y + uy) };
}

describe('lensOf', () => {
  it('magnifies around the pointer and keeps the point under it in place', () => {
    const at = { x: 400, y: 1200 };
    const lens = lensOf(at, [line], view, 2);
    expect(lens.transform).toContain(`scale(${MAGNIFIER_ZOOM})`);
    expect(mapped(lens.transform, at)).toEqual(at);
    expect(lens.box.x).toBeLessThan(at.x);
    expect(lens.box.x + lens.box.w).toBeGreaterThan(at.x);
  });

  it('shows a whole read line, as large as fits the view, inside the view', () => {
    const lens = lensOf({ x: 120, y: 520 }, [line], view, 2);
    // 800 wide in a 1000 wide view: less than 2.5x, so all of it fits.
    expect(lens.box.x).toBeGreaterThanOrEqual(view.x);
    expect(lens.box.x + lens.box.w).toBeLessThanOrEqual(view.x + view.w + 1e-9);
    const left = mapped(lens.transform, { x: line.x, y: line.y });
    const right = mapped(lens.transform, { x: line.x + line.w, y: line.y + line.h });
    expect(left.x).toBeGreaterThanOrEqual(lens.box.x);
    expect(right.x).toBeLessThanOrEqual(lens.box.x + lens.box.w);
    expect(right.x - left.x).toBeGreaterThan(line.w);
  });

  it('magnifies a short line the full amount', () => {
    const short = { x: 100, y: 500, w: 200, h: 40 };
    const lens = lensOf({ x: 150, y: 520 }, [short], view, 2);
    expect(lens.transform).toContain(`scale(${MAGNIFIER_ZOOM})`);
  });

  it('works on the part of the picture a viewer has zoomed to', () => {
    const zoomed = { x: 2000, y: 1000, w: 500, h: 400 };
    const wide = { x: 2000, y: 1100, w: 500, h: 20 };
    const lens = lensOf({ x: 2100, y: 1110 }, [wide], zoomed, 0.5);
    expect(lens.box.x).toBeGreaterThanOrEqual(zoomed.x);
    expect(lens.box.x + lens.box.w).toBeLessThanOrEqual(zoomed.x + zoomed.w + 1e-9);
  });

  it("puts a finger's lens above the finger, larger than the mouse's, showing the point under it", () => {
    const at = { x: 500, y: 1500 };
    const mouse = lensOf(at, [], view, 2);
    const finger = lensOf(at, [], view, 2, true);
    expect(finger.box.w).toBeGreaterThan(mouse.box.w);
    expect(finger.box.y + finger.box.h).toBeLessThan(at.y);
    const shown = mapped(finger.transform, at);
    expect(shown.x).toBeCloseTo(at.x);
    expect(shown.y).toBeGreaterThan(finger.box.y);
    expect(shown.y).toBeLessThan(finger.box.y + finger.box.h);
  });

  it("keeps a finger's lens on the picture near its top edge", () => {
    const lens = lensOf({ x: 500, y: 40 }, [], view, 2, true);
    expect(lens.box.y).toBeGreaterThanOrEqual(view.y);
  });

  it('shows a whole line above the finger', () => {
    const lens = lensOf({ x: 120, y: 520 }, [line], view, 2, true);
    expect(lens.box.y + lens.box.h).toBeLessThan(520);
  });
});
