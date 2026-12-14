/// <reference lib="dom" />
/**
 * Code that runs inside the review sheet page (compose.ts adds these functions to the page as
 * a script): compares pictures pixel by pixel and draws the outlines. Each function may only
 * call the others in SHEET_PAGE_FUNCTIONS, not anything imported.
 */

export type Box = [number, number, number, number];

interface DiffSettings {
  cell: number;
  threshold: number;
  merge: number;
  minCells: number;
}

export interface DrawArgs {
  rows: { panels: { diffWith?: number; boxes: Box[] }[] }[];
  highlight: string;
  diff: DiffSettings;
}

interface CellBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  n: number;
}

function sheetPixels(el: HTMLImageElement): ImageData {
  const c = document.createElement('canvas');
  c.width = el.naturalWidth;
  c.height = el.naturalHeight;
  const ctx = c.getContext('2d') as CanvasRenderingContext2D;
  ctx.drawImage(el, 0, 0);
  return ctx.getImageData(0, 0, c.width, c.height);
}

/** True when the pixel differs by more than `threshold` in a channel, or exists in one only. */
function sheetPixelDiffers(
  a: ImageData,
  b: ImageData,
  x: number,
  y: number,
  threshold: number,
): boolean {
  if (x >= a.width || x >= b.width || y >= a.height || y >= b.height) return true;
  const i = (y * a.width + x) * 4;
  const j = (y * b.width + x) * 4;
  for (let k = 0; k < 3; k += 1) {
    if (Math.abs((a.data[i + k] ?? 0) - (b.data[j + k] ?? 0)) > threshold) return true;
  }
  return false;
}

/** A grid of `cell`-pixel squares, 1 where any pixel in the square differs. */
function sheetChangedCells(a: ImageData, b: ImageData, diff: DiffSettings) {
  const w = Math.max(a.width, b.width);
  const h = Math.max(a.height, b.height);
  const gw = Math.ceil(w / diff.cell);
  const gh = Math.ceil(h / diff.cell);
  const hit = new Uint8Array(gw * gh);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const g = Math.floor(y / diff.cell) * gw + Math.floor(x / diff.cell);
      if (hit[g] !== 1 && sheetPixelDiffers(a, b, x, y, diff.threshold)) hit[g] = 1;
    }
  }
  return { hit, gw, gh };
}

/** The touching changed cells from `start`, as one box; marks them seen. */
function sheetFlood(
  hit: Uint8Array,
  seen: Uint8Array,
  gw: number,
  gh: number,
  start: number,
): CellBox {
  const box = { x0: gw, y0: gh, x1: 0, y1: 0, n: 0 };
  const stack = [start];
  seen[start] = 1;
  while (stack.length > 0) {
    const g = stack.pop() as number;
    const gx = g % gw;
    const gy = Math.floor(g / gw);
    box.x0 = Math.min(box.x0, gx);
    box.y0 = Math.min(box.y0, gy);
    box.x1 = Math.max(box.x1, gx);
    box.y1 = Math.max(box.y1, gy);
    box.n += 1;
    for (const [dx, dy] of [
      [-1, -1],
      [0, -1],
      [1, -1],
      [-1, 0],
      [1, 0],
      [-1, 1],
      [0, 1],
      [1, 1],
    ] as const) {
      const nx = gx + dx;
      const ny = gy + dy;
      const ng = ny * gw + nx;
      if (nx < 0 || ny < 0 || nx >= gw || ny >= gh || seen[ng] === 1 || hit[ng] !== 1) continue;
      seen[ng] = 1;
      stack.push(ng);
    }
  }
  return box;
}

/** Joins boxes that are `near` cells apart or closer, until none are. */
function sheetMergeBoxes(start: CellBox[], near: number): CellBox[] {
  let boxes = start;
  for (let merged = true; merged;) {
    merged = false;
    const out: CellBox[] = [];
    for (const b of boxes) {
      const o = out.find(
        (c) =>
          b.x0 <= c.x1 + near && c.x0 <= b.x1 + near && b.y0 <= c.y1 + near && c.y0 <= b.y1 + near,
      );
      if (o === undefined) {
        out.push({ ...b });
        continue;
      }
      o.x0 = Math.min(o.x0, b.x0);
      o.y0 = Math.min(o.y0, b.y0);
      o.x1 = Math.max(o.x1, b.x1);
      o.y1 = Math.max(o.y1, b.y1);
      o.n += b.n;
      merged = true;
    }
    boxes = out;
  }
  return boxes;
}

/** The areas where two pictures differ, in picture pixels. */
function sheetChangedBoxes(a: ImageData, b: ImageData, diff: DiffSettings): Box[] {
  const { hit, gw, gh } = sheetChangedCells(a, b, diff);
  const seen = new Uint8Array(gw * gh);
  const groups: CellBox[] = [];
  for (let s = 0; s < hit.length; s += 1) {
    if (hit[s] === 1 && seen[s] !== 1) groups.push(sheetFlood(hit, seen, gw, gh, s));
  }
  const c = diff.cell;
  return sheetMergeBoxes(groups, Math.ceil(diff.merge / c))
    .filter((g) => g.n >= diff.minCells)
    .map((g): Box => [g.x0 * c, g.y0 * c, (g.x1 - g.x0 + 1) * c, (g.y1 - g.y0 + 1) * c]);
}

/** Numbered outlines over a picture, on the canvas laid over it. */
function sheetDrawBoxes(el: HTMLImageElement, boxes: Box[], highlight: string): void {
  const canvas = el.nextElementSibling as HTMLCanvasElement;
  const scale = el.clientWidth / el.naturalWidth;
  canvas.width = el.clientWidth;
  canvas.height = el.clientHeight;
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  const pad = 3;
  boxes.forEach(([x, y, w, h], n) => {
    const [bx, by, bw, bh] = [
      x * scale - pad,
      y * scale - pad,
      w * scale + 2 * pad,
      h * scale + 2 * pad,
    ];
    ctx.fillStyle = `${highlight}22`;
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = highlight;
    ctx.lineWidth = 3;
    ctx.strokeRect(bx, by, bw, bh);
    // The number sits above the box, or inside it at the top edge of the picture.
    const ty = by < 16 ? by : by - 16;
    ctx.fillStyle = highlight;
    ctx.fillRect(bx - 1.5, ty, 18, 16);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 12px system-ui';
    ctx.fillText(String(n + 1), bx + 3, ty + 12);
  });
}

/** Fills a row's "Changed:" line, when no words were given, with how many areas it outlined. */
function sheetSummarise(r: number, counts: number[]): void {
  const line = document.querySelector(`[data-auto="${r}"]`);
  const known = counts.filter((n) => n !== undefined);
  if (line === null || known.length === 0) return;
  const most = Math.max(...known);
  line.innerHTML =
    most === 0
      ? '<b>Changed:</b> nothing visible'
      : `<b>Changed:</b> ${most} area${most === 1 ? '' : 's'} outlined (no notes given)`;
}

/** Compares and outlines every panel; returns the outlined area count per row and panel. */
function sheetDraw({ rows, highlight, diff }: DrawArgs): number[][] {
  const img = (r: number, p: number) =>
    document.querySelector<HTMLImageElement>(`img[data-row="${r}"][data-panel="${p}"]`);
  return rows.map((row, r) => {
    const counts: number[] = [];
    row.panels.forEach((panel, p) => {
      const el = img(r, p);
      if (el === null) return;
      const other = panel.diffWith === undefined ? null : img(r, panel.diffWith);
      const auto =
        other === null ? [] : sheetChangedBoxes(sheetPixels(el), sheetPixels(other), diff);
      if (other !== null) counts[p] = auto.length;
      sheetDrawBoxes(el, [...panel.boxes, ...auto], highlight);
    });
    sheetSummarise(r, counts);
    return counts;
  });
}

/** Everything the sheet page needs, as one script. */
export const SHEET_PAGE_SCRIPT = [
  'window.__name = (f) => f;',
  ...[
    sheetPixels,
    sheetPixelDiffers,
    sheetChangedCells,
    sheetFlood,
    sheetMergeBoxes,
    sheetChangedBoxes,
    sheetDrawBoxes,
    sheetSummarise,
    sheetDraw,
  ].map(String),
  'window.sheetDraw = sheetDraw;',
].join('\n');
