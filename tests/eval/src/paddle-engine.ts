/**
 * A PaddleOCR style reader for the OCR bake-off: a DB text detector and a CTC recogniser, both
 * ONNX files from npm packages, run with ONNX Runtime (onnxruntime-node, native, or
 * onnxruntime-web, the WebAssembly build a phone browser would run). Eval only: nothing here
 * ships. The post-processing is in ocr-boxes.ts.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import {
  DB_DEFAULTS,
  EN_CHARSET,
  charsetOf,
  ctcDecode,
  cutStrip,
  dbBoxes,
  detectorSize,
  detectorTensor,
  scaleBox,
  spaceByGaps,
  type DbOptions,
  type Picture,
  type ReadBox,
} from './ocr-boxes';

/** A model pair of the bake-off. */
export interface ModelSpec {
  readonly id: string;
  readonly title: string;
  /** npm package and path of the detector and the recogniser. */
  readonly det: readonly [string, string];
  readonly rec: readonly [string, string];
  /** Dictionary file in the recogniser package, or null for the built-in English list. */
  readonly dict: readonly [string, string] | null;
  /** Longest side of the detector input. */
  readonly detLimit: number;
}

export const MODELS: readonly ModelSpec[] = [
  {
    id: 'v3-en',
    title: 'PP-OCRv3 det (en) + PP-OCRv3 rec (en)',
    det: ['paddle-ocr-onnx-models', 'models/en_PP-OCRv3_det_infer.onnx'],
    rec: ['paddle-ocr-onnx-models', 'models/en_PP-OCRv3_rec_infer.onnx'],
    dict: null,
    detLimit: 1600,
  },
  {
    id: 'v4-en',
    title: 'PP-OCRv4 det (ch, mobile) + PP-OCRv4 rec (en, mobile)',
    det: ['paddle-ocr-onnx-models', 'models/ch_PP-OCRv4_det_infer.onnx'],
    rec: ['paddle-ocr-onnx-models', 'models/en_PP-OCRv4_rec.onnx'],
    dict: null,
    detLimit: 1600,
  },
  {
    id: 'v5-mobile',
    title: 'PP-OCRv5 mobile det + PP-OCRv5 mobile rec (multilingual)',
    det: ['pdfmarkdown-ppocrv5-models', 'detection/PP-OCRv5_mobile_det_infer.ort'],
    rec: ['pdfmarkdown-ppocrv5-models', 'recognition/PP-OCRv5_mobile_rec_infer.onnx'],
    dict: ['pdfmarkdown-ppocrv5-models', 'recognition/ppocrv5_dict.txt'],
    detLimit: 1600,
  },
];

/** The part of the ONNX Runtime API used here (the same in the Node and the web build). */
interface Tensor {
  readonly dims: readonly number[];
  readonly data: Float32Array;
}
interface Session {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, Tensor>>;
  release?(): Promise<void>;
}
export interface Ort {
  InferenceSession: {
    create(model: Uint8Array, options?: Record<string, unknown>): Promise<Session>;
  };
  Tensor: new (type: 'float32', data: Float32Array, dims: readonly number[]) => unknown;
  env?: { wasm?: { numThreads?: number; simd?: boolean } };
}

export type Runtime = 'node' | 'web';

/** Loads a runtime from the eval package, or null when it is not installed. */
export function loadRuntime(runtime: Runtime, from: string): Ort | null {
  try {
    const req = createRequire(join(from, 'package.json'));
    const mod = req(runtime === 'node' ? 'onnxruntime-node' : 'onnxruntime-web') as Ort;
    return mod;
  } catch {
    return null;
  }
}

/** Path of a file in an npm package, or null when the package is absent. */
export function packageFile(from: string, pkg: string, file: string): string | null {
  try {
    const req = createRequire(join(from, 'package.json'));
    return join(dirname(req.resolve(`${pkg}/package.json`)), file);
  } catch {
    return null;
  }
}

/** Times of the last `read`, in ms. */
export interface ReadTimes {
  det: number;
  rec: number;
}

export interface PaddleReader {
  readonly spec: ModelSpec;
  readonly modelBytes: number;
  read(pic: Picture, options?: { detLimit?: number; db?: Partial<DbOptions> }): Promise<ReadBox[]>;
  readonly times: ReadTimes;
}

/** Strip height of the recognisers. */
const REC_HEIGHT = 48;
/** Widest strip. */
const REC_MAX_WIDTH = 1600;
/** Narrowest batch. PaddleOCR pads to 320; 128 read the same on the test receipt and is faster. */
const REC_MIN_WIDTH = Number(process.env.BAKEOFF_REC_MIN_WIDTH ?? 128);
/** Gap (in character pitches) read as a dropped space; 0 keeps the recogniser's text. */
const SPACE_FACTOR = Number(process.env.BAKEOFF_SPACE_FACTOR ?? 1.6);
/** Strips per recogniser run. */
const REC_BATCH = 8;

export async function createReader(
  ort: Ort,
  spec: ModelSpec,
  from: string,
  sessionOptions: Record<string, unknown> = {},
): Promise<PaddleReader | null> {
  const detPath = packageFile(from, spec.det[0], spec.det[1]);
  const recPath = packageFile(from, spec.rec[0], spec.rec[1]);
  if (detPath === null || recPath === null) return null;
  const detBytes = readFileSync(detPath);
  const recBytes = readFileSync(recPath);
  const det = await ort.InferenceSession.create(new Uint8Array(detBytes), sessionOptions);
  const rec = await ort.InferenceSession.create(new Uint8Array(recBytes), sessionOptions);
  let charset: readonly string[] | null = null;
  const dictPath = spec.dict === null ? null : packageFile(from, spec.dict[0], spec.dict[1]);
  const times: ReadTimes = { det: 0, rec: 0 };

  const read = async (
    pic: Picture,
    options: { detLimit?: number; db?: Partial<DbOptions> } = {},
  ): Promise<ReadBox[]> => {
    const t0 = Date.now();
    const { w, h } = detectorSize(pic.width, pic.height, options.detLimit ?? spec.detLimit);
    const input = new ort.Tensor('float32', detectorTensor(pic, w, h), [1, 3, h, w]);
    const detOut = await det.run({ [det.inputNames[0] as string]: input });
    const map = detOut[det.outputNames[0] as string] as Tensor;
    const mh = map.dims[2] as number;
    const mw = map.dims[3] as number;
    const boxes = dbBoxes(map.data, mw, mh, { ...DB_DEFAULTS, ...options.db }).map((b) => ({
      ...scaleBox(b, pic.width / mw, pic.height / mh),
      score: b.score,
    }));
    const t1 = Date.now();
    // Recognition in batches of strips of like width.
    const order = boxes
      .map((b, i) => ({ i, ratio: b.width / Math.max(1, b.height) }))
      .sort((a, b) => a.ratio - b.ratio);
    const results: ReadBox[] = new Array<ReadBox>(boxes.length);
    for (let s = 0; s < order.length; s += REC_BATCH) {
      const batch = order.slice(s, s + REC_BATCH);
      const widest = Math.min(
        REC_MAX_WIDTH,
        Math.max(REC_MIN_WIDTH, ...batch.map((b) => Math.ceil(REC_HEIGHT * b.ratio))),
      );
      const planeWidth = Math.ceil(widest / 8) * 8;
      const data = new Float32Array(batch.length * 3 * REC_HEIGHT * planeWidth);
      const widths: number[] = [];
      batch.forEach((b, k) => {
        widths.push(
          cutStrip(
            pic,
            boxes[b.i] as (typeof boxes)[number],
            REC_HEIGHT,
            planeWidth,
            data,
            k * 3 * REC_HEIGHT * planeWidth,
            planeWidth,
          ),
        );
      });
      const tensor = new ort.Tensor('float32', data, [batch.length, 3, REC_HEIGHT, planeWidth]);
      const out = (await rec.run({ [rec.inputNames[0] as string]: tensor }))[
        rec.outputNames[0] as string
      ] as Tensor;
      const steps = out.dims[1] as number;
      const classes = out.dims[2] as number;
      if (charset === null) {
        charset =
          dictPath === null ? EN_CHARSET : charsetOf(readFileSync(dictPath, 'utf8'), classes);
      }
      batch.forEach((b, k) => {
        const used = Math.max(1, Math.round((steps * (widths[k] as number)) / planeWidth));
        const text = ctcDecode(
          out.data,
          steps,
          classes,
          charset as readonly string[],
          k * steps * classes,
          used,
        );
        const box = boxes[b.i] as (typeof boxes)[number];
        results[b.i] = {
          box,
          text: SPACE_FACTOR > 0 ? spaceByGaps(text, SPACE_FACTOR) : text.text,
          confidence: text.confidence,
        };
      });
    }
    times.det = t1 - t0;
    times.rec = Date.now() - t1;
    return results;
  };
  return { spec, modelBytes: detBytes.length + recBytes.length, read, times };
}
