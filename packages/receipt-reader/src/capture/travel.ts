/*
 * How far the phone moved down a receipt since the last photo (02 Architecture 13.3). Pure.
 *
 * Each picture gets a row profile: for every row, the mean darkness of a few strips across the
 * paper. The strips follow the paper edges, so moving the phone sideways does not change them,
 * and several strips tell apart rows of print that would look the same as one mean. A move down
 * the receipt shifts the profile up; the shift with the best normalised correlation between the
 * profile of the last photo and the live one is the travel. What is left in common is the
 * overlap. Print rows repeat, so a guess near the last one is tried first.
 */

import type { GreyImage } from '../text/image';
import type { PaperEdges } from '../text/paper';
import type { CaptureConfig } from './config';
import { edgeAt } from './frame';

/** Row profile of a picture: `rows` by `strips` mean darkness values (0 to 255). */
export interface RowProfile {
  readonly rows: number;
  readonly strips: number;
  /** Row by row: `data[y * strips + k]`. */
  readonly data: Float32Array;
}

/** One measured travel between a photo and a live picture. */
export interface TravelMatch {
  /**
   * Rows that the print moved up from the photo to the live picture: the phone moved down the
   * receipt. Negative when the phone moved up.
   */
  readonly shift: number;
  /** Share of the picture height that the two have in common (0 to 1). */
  readonly overlap: number;
  /** Normalised correlation of the match (up to 1). */
  readonly score: number;
}

/**
 * The row profile of a grey picture between the paper edges (the whole width with no paper),
 * into `out` when it has the right size. Each strip of each row is the mean darkness of its
 * pixels.
 */
export function rowProfile(
  grey: GreyImage,
  edges: PaperEdges | null,
  config: CaptureConfig,
  out?: Float32Array,
): RowProfile {
  const { width, height, data } = grey;
  const strips = Math.max(1, config.profileStrips);
  const size = height * strips;
  const profile = out !== undefined && out.length === size ? out : new Float32Array(size);
  for (let y = 0; y < height; y += 1) {
    let x0 = 0;
    let x1 = width;
    if (edges !== null) {
      const l = edgeAt(edges.left, y);
      const r = edgeAt(edges.right, y);
      const inset = (r - l) * config.profileInset;
      x0 = Math.max(0, Math.min(width - 1, Math.round(l + inset)));
      x1 = Math.max(x0 + 1, Math.min(width, Math.round(r - inset)));
    }
    const step = (x1 - x0) / strips;
    const row = y * width;
    let rowSum = 0;
    for (let k = 0; k < strips; k += 1) {
      const a = Math.floor(x0 + k * step);
      const b = Math.max(a + 1, Math.floor(x0 + (k + 1) * step));
      let s = 0;
      for (let x = a; x < b; x += 1) s += 255 - (data[row + x] ?? 0);
      profile[y * strips + k] = s / (b - a);
      rowSum += s / (b - a);
    }
    // Only where in the row the print is: every print row is dark on the whole, so the mean of a
    // row repeats with the line pitch and would match at every pitch.
    const rowMean = rowSum / strips;
    for (let k = 0; k < strips; k += 1) {
      profile[y * strips + k] = (profile[y * strips + k] ?? 0) - rowMean;
    }
  }
  return { rows: height, strips, data: profile };
}

/**
 * Normalised correlation of the photo and the live profile at one shift, or null when the rows in
 * common have nothing to match on. Each strip is centred on its own mean over those rows, so a
 * light that falls off across the paper does not match at every shift.
 */
function correlation(
  photo: RowProfile,
  live: RowProfile,
  shift: number,
  means: Float64Array,
  minVariance: number,
): number | null {
  const rows = Math.min(photo.rows, live.rows);
  const n = rows - Math.abs(shift);
  if (n <= 0) return null;
  const k = photo.strips;
  const a0 = Math.max(0, shift) * k;
  const b0 = Math.max(0, -shift) * k;
  const len = n * k;
  means.fill(0);
  for (let i = 0; i < len; i += 1) {
    const s = i % k;
    means[s] = (means[s] ?? 0) + (photo.data[a0 + i] ?? 0);
    means[k + s] = (means[k + s] ?? 0) + (live.data[b0 + i] ?? 0);
  }
  for (let s = 0; s < 2 * k; s += 1) means[s] = (means[s] ?? 0) / n;
  let cov = 0;
  let va = 0;
  let vb = 0;
  for (let i = 0; i < len; i += 1) {
    const s = i % k;
    const da = (photo.data[a0 + i] ?? 0) - (means[s] ?? 0);
    const db = (live.data[b0 + i] ?? 0) - (means[k + s] ?? 0);
    cov += da * db;
    va += da * da;
    vb += db * db;
  }
  // Blank paper has nothing to match on.
  if (va / len < minVariance || vb / len < minVariance) return null;
  return cov / Math.sqrt(va * vb);
}

/**
 * The travel from a photo to a live picture, with shifts from `range.from` to `range.to` rows
 * (both included), or null when no shift leaves `travelMinOverlap` in common with a correlation
 * of at least `travelMinScore`. With a `guess`, the best shift within `travelStepMax` of the
 * height of it wins unless a shift further away scores clearly better (`travelGuessMargin`):
 * rows of print repeat, and the phone moves little between two looks.
 */
export function estimateTravel(
  photo: RowProfile,
  live: RowProfile,
  range: { from: number; to: number },
  config: CaptureConfig,
  guess: number | null = null,
): TravelMatch | null {
  if (photo.rows !== live.rows || photo.strips !== live.strips || photo.rows === 0) return null;
  const rows = photo.rows;
  const minRows = Math.max(2, Math.ceil(rows * config.travelMinOverlap));
  const lo = Math.max(-(rows - minRows), Math.ceil(range.from));
  const hi = Math.min(rows - minRows, Math.floor(range.to));
  const window = rows * config.travelStepMax;
  const means = new Float64Array(2 * photo.strips);
  let best: TravelMatch | null = null;
  let near: TravelMatch | null = null;
  for (let shift = lo; shift <= hi; shift += 1) {
    const score = correlation(photo, live, shift, means, config.travelMinVariance);
    if (score === null) continue;
    const match = { shift, overlap: (rows - Math.abs(shift)) / rows, score };
    if (best === null || score > best.score) best = match;
    if (
      guess !== null &&
      Math.abs(shift - guess) <= window &&
      (near === null || score > near.score)
    ) {
      near = match;
    }
  }
  const chosen =
    near !== null && best !== null && near.score >= best.score - config.travelGuessMargin
      ? near
      : best;
  return chosen !== null && chosen.score >= config.travelMinScore ? chosen : null;
}

/**
 * The travel with a guess (the last travel, or null): every shift from `travelBackMax` of the
 * height up to the least overlap down, the guess preferred.
 */
export function trackTravel(
  photo: RowProfile,
  live: RowProfile,
  guess: number | null,
  config: CaptureConfig,
): TravelMatch | null {
  const rows = photo.rows;
  return estimateTravel(
    photo,
    live,
    { from: -rows * config.travelBackMax, to: rows },
    config,
    guess,
  );
}

/** A copy of a profile that a later look cannot overwrite. */
export function copyProfile(profile: RowProfile): RowProfile {
  return { rows: profile.rows, strips: profile.strips, data: profile.data.slice() };
}
