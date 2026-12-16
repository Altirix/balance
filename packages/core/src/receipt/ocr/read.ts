/*
 * One reading of a picture by the device reader (D33, 02 Architecture 13): the text detector,
 * then the line recogniser on a strip of each text box. The models run in an ONNX runtime that
 * the caller owns (onnxruntime-web in the app's worker, onnxruntime-node or -web in the eval
 * harness): this file only sees the small part of its API below, so it stays pure and the app
 * and the harness share one implementation. No timer, no I/O.
 */
import { scaleBox } from './geometry';
import { DB_DEFAULTS, dbBoxes, detectorSize, detectorTensor, type DbOptions } from './detect';
import type { OcrPicture } from './picture';
import { ctcDecode, cutStrip, EN_CHARSET, spaceByGaps } from './recognise';
import type { ReadBox } from './rows';

/** An output tensor of a model run. `dispose` lets its buffer go (onnxruntime-web has it). */
export interface OcrModelTensor {
  readonly dims: readonly number[];
  readonly data: unknown;
  dispose?(): void;
}

/** The part of an inference session that the reader uses. */
export interface OcrModelSession {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, OcrModelTensor>>;
}

/** The two models of the reader, and the way to make an input tensor of the runtime. */
export interface OcrModels {
  readonly detector: OcrModelSession;
  readonly recogniser: OcrModelSession;
  /** Makes a float32 input tensor of the runtime (`new ort.Tensor('float32', data, dims)`). */
  readonly tensor: (data: Float32Array, dims: readonly number[]) => unknown;
  /**
   * The recogniser classes after the blank, or a function of the class count (for a
   * dictionary file). Default: the English list of PP-OCRv3 and v4 (`EN_CHARSET`).
   */
  readonly charset?: readonly string[] | ((classes: number) => readonly string[]);
}

/** Settings of one reading. The defaults are the ones the bake-off measured best. */
export interface OcrReadOptions {
  /** Longest side of the detector input, in pixels. */
  readonly detLimit?: number;
  /** DB post-processing settings over `DB_DEFAULTS`. */
  readonly db?: Partial<DbOptions>;
  /** Gap (in character pitches) read as a dropped space; 0 keeps the recogniser's text. */
  readonly spaceFactor?: number;
  /** Narrowest recogniser batch, in pixels. PaddleOCR pads to 320; 128 read the same. */
  readonly recMinWidth?: number;
  /** Strips per recogniser run. */
  readonly recBatch?: number;
}

/** Defaults of `OcrReadOptions`. */
export const OCR_READ_DEFAULTS = {
  detLimit: 1600,
  spaceFactor: 1.6,
  recMinWidth: 128,
  recBatch: 8,
} as const;

/** Strip height of the recognisers. */
export const OCR_REC_HEIGHT = 48;
/** Widest strip. */
export const OCR_REC_MAX_WIDTH = 1600;

/** What a reading reports while it runs. */
export interface OcrReadHooks {
  /** Share of the work done, 0 to 1. The detector counts as the first tenth. */
  readonly onProgress?: (share: number) => void;
  /** Called after the detector with the number of text boxes found. */
  readonly onDetected?: (boxes: number) => void;
  /** Checked between model runs: true stops the reading with `OcrReadStopped`. */
  readonly stopped?: () => boolean;
}

/** Thrown when `stopped` says so between two model runs. */
export class OcrReadStopped extends Error {
  constructor() {
    super('ocr reading stopped');
    this.name = 'OcrReadStopped';
  }
}

/** Share of the progress given to the detector. */
const DETECTOR_SHARE = 0.1;

function floats(tensor: OcrModelTensor): Float32Array {
  if (!(tensor.data instanceof Float32Array)) throw new Error('ocr model output is not float32');
  return tensor.data;
}

/**
 * Reads the text boxes of a picture: the detector on the picture scaled to `detLimit`, the DB
 * post-processing, then the recogniser on strips of like width in batches. Each output tensor is
 * disposed as soon as it is decoded. The boxes are in the picture's pixels; give them to
 * `toOcrPage` for the layout reader.
 */
export async function readOcrBoxes(
  models: OcrModels,
  pic: OcrPicture,
  options: OcrReadOptions = {},
  hooks: OcrReadHooks = {},
): Promise<ReadBox[]> {
  const detLimit = options.detLimit ?? OCR_READ_DEFAULTS.detLimit;
  const spaceFactor = options.spaceFactor ?? OCR_READ_DEFAULTS.spaceFactor;
  const minWidth = options.recMinWidth ?? OCR_READ_DEFAULTS.recMinWidth;
  const batchSize = Math.max(1, options.recBatch ?? OCR_READ_DEFAULTS.recBatch);
  const check = () => {
    if (hooks.stopped?.() === true) throw new OcrReadStopped();
  };
  const { detector, recogniser } = models;

  check();
  hooks.onProgress?.(0);
  const { w, h } = detectorSize(pic.width, pic.height, detLimit);
  const input = models.tensor(detectorTensor(pic, w, h), [1, 3, h, w]);
  const detOut = await detector.run({ [detector.inputNames[0] as string]: input });
  const map = detOut[detector.outputNames[0] as string];
  if (map === undefined) throw new Error('ocr detector gave no output');
  const mh = map.dims[2] as number;
  const mw = map.dims[3] as number;
  let found;
  try {
    found = dbBoxes(floats(map), mw, mh, { ...DB_DEFAULTS, ...options.db });
  } finally {
    for (const t of Object.values(detOut)) t.dispose?.();
  }
  const boxes = found.map((b) => ({
    ...scaleBox(b, pic.width / mw, pic.height / mh),
    score: b.score,
  }));
  hooks.onDetected?.(boxes.length);
  hooks.onProgress?.(DETECTOR_SHARE);

  // Recognition in batches of strips of like width.
  const order = boxes
    .map((b, i) => ({ i, ratio: b.width / Math.max(1, b.height) }))
    .sort((a, b) => a.ratio - b.ratio);
  const results = new Array<ReadBox>(boxes.length);
  let charset: readonly string[] | null =
    models.charset === undefined
      ? EN_CHARSET
      : typeof models.charset === 'function'
        ? null
        : models.charset;
  for (let s = 0; s < order.length; s += batchSize) {
    check();
    const batch = order.slice(s, s + batchSize);
    const widest = Math.min(
      OCR_REC_MAX_WIDTH,
      Math.max(minWidth, ...batch.map((b) => Math.ceil(OCR_REC_HEIGHT * b.ratio))),
    );
    const planeWidth = Math.ceil(widest / 8) * 8;
    const stride = 3 * OCR_REC_HEIGHT * planeWidth;
    const data = new Float32Array(batch.length * stride);
    const widths = batch.map((b, k) =>
      cutStrip(
        pic,
        boxes[b.i] as (typeof boxes)[number],
        OCR_REC_HEIGHT,
        planeWidth,
        data,
        k * stride,
        planeWidth,
      ),
    );
    const tensor = models.tensor(data, [batch.length, 3, OCR_REC_HEIGHT, planeWidth]);
    const recOut = await recogniser.run({ [recogniser.inputNames[0] as string]: tensor });
    try {
      const out = recOut[recogniser.outputNames[0] as string];
      if (out === undefined) throw new Error('ocr recogniser gave no output');
      const steps = out.dims[1] as number;
      const classes = out.dims[2] as number;
      const probs = floats(out);
      if (charset === null && typeof models.charset === 'function')
        charset = models.charset(classes);
      batch.forEach((b, k) => {
        const used = Math.max(1, Math.round((steps * (widths[k] as number)) / planeWidth));
        const text = ctcDecode(
          probs,
          steps,
          classes,
          charset ?? EN_CHARSET,
          k * steps * classes,
          used,
        );
        results[b.i] = {
          box: boxes[b.i] as (typeof boxes)[number],
          text: spaceFactor > 0 ? spaceByGaps(text, spaceFactor) : text.text,
          confidence: text.confidence,
        };
      });
    } finally {
      for (const t of Object.values(recOut)) t.dispose?.();
    }
    hooks.onProgress?.(
      DETECTOR_SHARE +
        ((1 - DETECTOR_SHARE) * Math.min(order.length, s + batchSize)) / order.length,
    );
  }
  hooks.onProgress?.(1);
  return results;
}
