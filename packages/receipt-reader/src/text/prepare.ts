import {
  cropGrey,
  findPaper,
  flattenBackground,
  greyFromRgba,
  scaleToPaperWidth,
  stretchContrast,
  type GreyImage,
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
 * The picture for the reader (D33), from the RGBA pixels of an upright photo. The paper is made
 * straight (paper.ts) and stays grey: a hard threshold broke the print at the paper's edge, and the
 * model was trained on grey photos (tests/eval/results/ocr-bakeoff.md).
 *
 * With no paper found (a photo of something else, or no paper edge in the picture), the sides are
 * cropped to the paper box, and the picture scaled.
 */

const STRAIGHT_PAPER_WIDTH = 900;
const STRAIGHT_STEPS = ['grey_balanced', 'paper_straightened', 'contrast', 'rows_levelled'];
const FLAT_STEPS = ['grey', 'paper_cropped', 'shade_evened', 'contrast', 'scaled'];

/** A corner of the paper outline, in pixels of the photo. */
export interface OutlinePoint {
  readonly x: number;
  readonly y: number;
}

/** A prepared picture with what a viewer shows beside it. */
export interface ReceiptPreparationView {
  readonly image: GreyImage;
  /** The paper found on the photo: top left, top right, bottom right, bottom left. */
  readonly outline: readonly OutlinePoint[] | null;
  /** What was done to the photo, in order, as codes a viewer can name. */
  readonly steps: readonly string[];
}

function paperOutline({ left, right, y0, y1 }: PaperEdges): readonly OutlinePoint[] {
  const pointAt = (line: PaperEdges['left'], y: number) => ({ x: line.a + line.b * y, y });
  return [pointAt(left, y0), pointAt(right, y0), pointAt(right, y1), pointAt(left, y1)];
}

/** The picture of a page that lies flat, such as a rendered PDF page: evened out, at its size. */
export function prepareFlatPage(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
): ReceiptPreparationView {
  const grey = greyFromRgba(rgba, width, height);
  const paper = findPaper(rgba, width, height);
  const cropped = paper === null ? grey : cropGrey(grey, paper);
  const image = stretchContrast(flattenBackground(cropped));
  return { image, outline: null, steps: FLAT_STEPS };
}

/** The picture the device reader reads for one photo. */
export function prepareReceiptView(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
): ReceiptPreparationView {
  const edges = findPaperEdges(rgba, width, height);
  if (edges === null) {
    const flat = prepareFlatPage(rgba, width, height);
    return { ...flat, image: scaleToPaperWidth(flat.image) };
  }
  const paper = rectifyPaper(balancedGrey(rgba, width, height), edges, STRAIGHT_PAPER_WIDTH);
  const image = stretchContrast(paper);
  return {
    image: shearRows(image, rowSlopes(image)),
    outline: paperOutline(edges),
    steps: STRAIGHT_STEPS,
  };
}
