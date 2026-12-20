import { at } from '@balance/core';
import {
  blurThreshold,
  cropGrey,
  findPaper,
  flattenBackground,
  greyFromRgba,
  MAX_SCALE,
  MIN_SCALE,
  PAPER_WIDTH,
  scaleGrey,
  stretchContrast,
  type GreyImage,
  type PixelBox,
  type PrepareOptions,
  type PreparedReceiptImage,
} from './image';
import {
  balancedGrey,
  findPaperEdges,
  rectifyPaper,
  rowSlopes,
  shearRows,
  type PaperEdges,
} from './paper';

/*
 * The picture for the reader (D33), from the RGBA pixels of an upright photo. The default
 * preparation makes the paper straight (paper.ts) and gives the engine black print on white:
 *
 *   1. grey with light and shade evened out per channel (`balancedGrey`);
 *   2. the paper edges (`findPaperEdges`); the paper cut out and made straight, `paperWidth`
 *      pixels wide (`rectifyPaper`);
 *   3. the contrast stretched; the slope of the rows undone band by band (`rowSlopes`);
 *   4. a light blur and a threshold (`blurThreshold`).
 *
 * The same photo can be prepared in a few ways (`RECEIPT_READINGS`) and each read: OCR errors
 * of one preparation are not those of another, and `fuseReadings` lets the readings vote.
 * `prepareReceiptReadings` makes them with the shared steps done once.
 *
 * With no paper found (a photo of something else, or no paper edge in the picture), the earlier
 * preparation is used: crop the sides to the paper box, scale, contrast.
 */

const STRAIGHT_PAPER_WIDTH = 900;
const DEFAULT_BAND = 360;
const DEFAULT_THRESHOLD = 170;

/** One way to prepare a photo for a reading. */
export type ReceiptReadingOptions = Pick<
  PrepareOptions,
  'paperWidth' | 'inkBlue' | 'band' | 'threshold' | 'contrast'
>;

/** Thresholded preparations of a photo, straightened and black on white. */
export const RECEIPT_READINGS: readonly ReceiptReadingOptions[] = [
  { band: 360, inkBlue: null },
  { band: 240, inkBlue: 0.08 },
  { band: 240, inkBlue: null, paperWidth: 1000 },
];

/**
 * The preparation for the PaddleOCR reader of the device (D33, 02 Architecture 13): the paper made
 * straight and the rows level as in `RECEIPT_READINGS`, but grey, with no hard threshold.
 */
export const PADDLE_READING: ReceiptReadingOptions = { band: 360, inkBlue: null, threshold: null };

function legacy(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  options: PrepareOptions,
): PreparedReceiptImage {
  let image = greyFromRgba(rgba, width, height);
  const paper = options.crop === false ? null : findPaper(rgba, width, height);
  if (paper !== null) image = cropGrey(image, paper);
  if (options.contrast !== false) image = stretchContrast(flattenBackground(image));
  const target = options.paperWidth === undefined ? PAPER_WIDTH : options.paperWidth;
  let scale = 1;
  if (target !== null && image.width > 0) {
    scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, target / image.width));
    image = scaleGrey(image, scale);
  }
  return { image, paper, scale, straightened: false };
}

function edgeBox(edges: PaperEdges, width: number): PixelBox {
  const xs = [
    edges.left.a + edges.left.b * edges.y0,
    edges.left.a + edges.left.b * edges.y1,
    edges.right.a + edges.right.b * edges.y0,
    edges.right.a + edges.right.b * edges.y1,
  ];
  return {
    x0: Math.max(0, Math.floor(Math.min(...xs))),
    y0: edges.y0,
    x1: Math.min(width, Math.ceil(Math.max(...xs))),
    y1: edges.y1,
  };
}

function straighten(
  grey: GreyImage,
  edges: PaperEdges,
  reading: ReceiptReadingOptions,
): { image: GreyImage; scale: number } {
  const mid = (edges.y0 + edges.y1) / 2;
  const paperMid = edges.right.a + edges.right.b * mid - (edges.left.a + edges.left.b * mid);
  const target =
    reading.paperWidth === null
      ? Math.round(paperMid)
      : (reading.paperWidth ?? STRAIGHT_PAPER_WIDTH);
  const rect = rectifyPaper(grey, edges, { width: target });
  let image = reading.contrast === false ? rect.image : stretchContrast(rect.image);
  image = shearRows(image, rowSlopes(image, reading.band ?? DEFAULT_BAND));
  const threshold = reading.threshold === undefined ? DEFAULT_THRESHOLD : reading.threshold;
  if (threshold !== null) image = blurThreshold(image, threshold);
  return { image, scale: target / Math.max(1, paperMid) };
}

/** The result of `prepareReceiptReadings`. */
export interface PreparedReceiptReadings {
  readonly images: readonly GreyImage[];
  readonly edges: PaperEdges | null;
}

/** Pictures of one photo for several readings (`RECEIPT_READINGS` or a part of it). */
export function prepareReceiptReadings(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  readings: readonly ReceiptReadingOptions[] = RECEIPT_READINGS.slice(0, 1),
): PreparedReceiptReadings {
  const edges = findPaperEdges(rgba, width, height);
  if (edges === null) {
    return {
      images: readings.map(
        (r) =>
          legacy(
            rgba,
            width,
            height,
            r.paperWidth === undefined ? {} : { paperWidth: r.paperWidth },
          ).image,
      ),
      edges: null,
    };
  }
  const greys = new Map<string, GreyImage>();
  const images = readings.map((reading) => {
    const ink = reading.inkBlue ?? null;
    const key = String(ink);
    let grey = greys.get(key);
    if (grey === undefined) {
      grey = balancedGrey(
        rgba,
        width,
        height,
        ink === null ? { removeInk: false } : { removeInk: true, inkBlue: ink },
      );
      greys.set(key, grey);
    }
    return straighten(grey, edges, reading).image;
  });
  return { images, edges };
}

/** The picture for the reader from the RGBA pixels of an upright photo. */
export function prepareReceiptImage(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  options: PrepareOptions = {},
): PreparedReceiptImage {
  if (options.straighten === false) return legacy(rgba, width, height, options);
  const edges = findPaperEdges(rgba, width, height);
  if (edges === null) return legacy(rgba, width, height, options);
  const ink = options.inkBlue ?? null;
  const grey = balancedGrey(
    rgba,
    width,
    height,
    ink === null ? { removeInk: false } : { removeInk: true, inkBlue: ink },
  );
  const { image, scale } = straighten(grey, edges, options);
  return { image, paper: edgeBox(edges, width), scale, straightened: true };
}

/** A corner of the paper outline, in pixels of the photo. */
export interface OutlinePoint {
  readonly x: number;
  readonly y: number;
}

/**
 * The paper outline on the photo from its edges: top left, top right, bottom right, bottom left.
 * For a viewer that draws where the paper was found.
 */
export function paperOutline(edges: PaperEdges): readonly OutlinePoint[] {
  const pointAt = (line: PaperEdges['left'], y: number): OutlinePoint => ({
    x: line.a + line.b * y,
    y,
  });
  return [
    pointAt(edges.left, edges.y0),
    pointAt(edges.right, edges.y0),
    pointAt(edges.right, edges.y1),
    pointAt(edges.left, edges.y1),
  ];
}

/** The steps that made a prepared picture, in order, as codes a viewer can name. */
export function preparationSteps(
  reading: ReceiptReadingOptions,
  straightened: boolean,
): readonly string[] {
  if (!straightened) return ['grey', 'paper_cropped', 'shade_evened', 'contrast', 'scaled'];
  const threshold = reading.threshold === undefined ? DEFAULT_THRESHOLD : reading.threshold;
  return [
    'grey_balanced',
    ...((reading.inkBlue ?? null) === null ? [] : ['pen_removed']),
    'paper_straightened',
    ...(reading.contrast === false ? [] : ['contrast']),
    'rows_levelled',
    ...(threshold === null ? [] : ['threshold']),
  ];
}

/** A prepared picture with what a viewer shows beside it. */
export interface ReceiptPreparationView {
  readonly image: GreyImage;
  readonly outline: readonly OutlinePoint[] | null;
  readonly steps: readonly string[];
}

/**
 * The picture the device reader would read for one photo and one preparation, without reading it:
 * for a viewer of the prepared photo, before a scan or for a photo that goes to the server reader.
 */
export function prepareReceiptView(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  reading: ReceiptReadingOptions = at(RECEIPT_READINGS, 0),
): ReceiptPreparationView {
  const prepared = prepareReceiptReadings(rgba, width, height, [reading]);
  return {
    image: at(prepared.images, 0),
    outline: prepared.edges === null ? null : paperOutline(prepared.edges),
    steps: preparationSteps(reading, prepared.edges !== null),
  };
}
