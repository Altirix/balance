/// <reference lib="dom" />

/** [x, y, width, height] in a picture's pixels. */
export type Box = [number, number, number, number];

export interface DrawArgs {
  /** Per row and panel: the index of the panel it is compared with, and boxes drawn by hand. */
  rows: { panels: { diffWith?: number; boxes: Box[] }[] }[];
  highlight: string;
  diff: { cell: number; threshold: number; merge: number; minCells: number };
}

/*
 * These run inside the review sheet page (Playwright sends their source, so they use nothing
 * from outside): `sheetCompare` finds the changed areas of each panel against the one it names,
 * cell by cell, then `sheetOutline` draws them with the hand boxes.
 */

/** Per row and panel: the changed areas, or null where the panel is compared with nothing. */
export function sheetCompare({ rows, diff }: Omit<DrawArgs, 'highlight'>): (Box[] | null)[][] {
  type Group = { x0: number; y0: number; x1: number; y1: number; n: number };
  const pixels = (el: HTMLImageElement) => {
    const c = document.createElement('canvas');
    c.width = el.naturalWidth;
    c.height = el.naturalHeight;
    const ctx = c.getContext('2d');
    if (ctx === null) throw new Error('no 2d canvas');
    ctx.drawImage(el, 0, 0);
    return ctx.getImageData(0, 0, c.width, c.height);
  };
  // A pixel differs by more than `threshold` in a channel, or exists in one picture only.
  const differs = (a: ImageData, b: ImageData, x: number, y: number) => {
    if (x >= a.width || x >= b.width || y >= a.height || y >= b.height) return true;
    const i = (y * a.width + x) * 4;
    const j = (y * b.width + x) * 4;
    return [0, 1, 2].some(
      (k) => Math.abs((a.data[i + k] ?? 0) - (b.data[j + k] ?? 0)) > diff.threshold,
    );
  };
  // The touching changed cells from `start`, as one group; marks them seen.
  const flood = (hit: Uint8Array, seen: Uint8Array, gw: number, gh: number, start: number) => {
    const box: Group = { x0: gw, y0: gh, x1: 0, y1: 0, n: 0 };
    const stack = [start];
    seen[start] = 1;
    for (let g = stack.pop(); g !== undefined; g = stack.pop()) {
      const gx = g % gw;
      const gy = Math.floor(g / gw);
      Object.assign(box, {
        x0: Math.min(box.x0, gx),
        y0: Math.min(box.y0, gy),
        x1: Math.max(box.x1, gx),
        y1: Math.max(box.y1, gy),
        n: box.n + 1,
      });
      for (const dy of [-1, 0, 1])
        for (const dx of [-1, 0, 1]) {
          const [nx, ny] = [gx + dx, gy + dy];
          const ng = ny * gw + nx;
          if (nx < 0 || ny < 0 || nx >= gw || ny >= gh || seen[ng] === 1 || hit[ng] !== 1) continue;
          seen[ng] = 1;
          stack.push(ng);
        }
    }
    return box;
  };
  // Joins groups that are `near` cells apart or closer, until none are.
  const merge = (start: Group[], near: number) => {
    let groups = start;
    for (let merged = true; merged;) {
      merged = false;
      const out: Group[] = [];
      for (const b of groups) {
        const o = out.find(
          (c) =>
            b.x0 <= c.x1 + near &&
            c.x0 <= b.x1 + near &&
            b.y0 <= c.y1 + near &&
            c.y0 <= b.y1 + near,
        );
        if (o === undefined) out.push({ ...b });
        else {
          Object.assign(o, {
            x0: Math.min(o.x0, b.x0),
            y0: Math.min(o.y0, b.y0),
            x1: Math.max(o.x1, b.x1),
            y1: Math.max(o.y1, b.y1),
            n: o.n + b.n,
          });
          merged = true;
        }
      }
      groups = out;
    }
    return groups;
  };
  const changedBoxes = (a: ImageData, b: ImageData): Box[] => {
    const c = diff.cell;
    const [w, h] = [Math.max(a.width, b.width), Math.max(a.height, b.height)];
    const [gw, gh] = [Math.ceil(w / c), Math.ceil(h / c)];
    const hit = new Uint8Array(gw * gh);
    for (let y = 0; y < h; y += 1)
      for (let x = 0; x < w; x += 1) {
        const g = Math.floor(y / c) * gw + Math.floor(x / c);
        if (hit[g] !== 1 && differs(a, b, x, y)) hit[g] = 1;
      }
    const seen = new Uint8Array(gw * gh);
    const groups: Group[] = [];
    for (let s = 0; s < hit.length; s += 1)
      if (hit[s] === 1 && seen[s] !== 1) groups.push(flood(hit, seen, gw, gh, s));
    return merge(groups, Math.ceil(diff.merge / c))
      .filter((g) => g.n >= diff.minCells)
      .map((g): Box => [g.x0 * c, g.y0 * c, (g.x1 - g.x0 + 1) * c, (g.y1 - g.y0 + 1) * c]);
  };
  const img = (r: number, p: number) =>
    document.querySelector<HTMLImageElement>(`img[data-row="${r}"][data-panel="${p}"]`);
  return rows.map((row, r) =>
    row.panels.map((panel, p) => {
      const el = img(r, p);
      const other = panel.diffWith === undefined ? null : img(r, panel.diffWith);
      return el === null || other === null ? null : changedBoxes(pixels(el), pixels(other));
    }),
  );
}

/** Draws numbered outlines over each picture and fills the "Changed:" lines; returns the counts. */
export function sheetOutline({
  rows,
  highlight,
  found,
}: Omit<DrawArgs, 'diff'> & { found: (Box[] | null)[][] }): number[][] {
  // Numbered outlines on the canvas laid over a picture; the number sits above each box.
  const outline = (el: HTMLImageElement, boxes: Box[]) => {
    const canvas = el.nextElementSibling;
    if (!(canvas instanceof HTMLCanvasElement)) return;
    const scale = el.clientWidth / el.naturalWidth;
    canvas.width = el.clientWidth;
    canvas.height = el.clientHeight;
    const ctx = canvas.getContext('2d');
    if (ctx === null) throw new Error('no 2d canvas');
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
      const ty = by < 16 ? by : by - 16;
      ctx.fillStyle = highlight;
      ctx.fillRect(bx - 1.5, ty, 18, 16);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 12px system-ui';
      ctx.fillText(String(n + 1), bx + 3, ty + 12);
    });
  };
  return rows.map((row, r) => {
    const counts: number[] = [];
    row.panels.forEach((panel, p) => {
      const el = document.querySelector<HTMLImageElement>(
        `img[data-row="${r}"][data-panel="${p}"]`,
      );
      if (el === null) return;
      const auto = found[r]?.[p] ?? null;
      if (auto !== null) counts[p] = auto.length;
      outline(el, [...panel.boxes, ...(auto ?? [])]);
    });
    // With no words given, the "Changed:" line says how many areas were outlined.
    const line = document.querySelector(`[data-auto="${r}"]`);
    const known = counts.filter((n) => n !== undefined);
    if (line !== null && known.length > 0) {
      const most = Math.max(...known);
      line.innerHTML =
        most === 0
          ? '<b>Changed:</b> nothing visible'
          : `<b>Changed:</b> ${most} area${most === 1 ? '' : 's'} outlined (no notes given)`;
    }
    return counts;
  });
}
