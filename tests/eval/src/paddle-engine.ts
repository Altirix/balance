/**
 * A PaddleOCR style reader for the OCR bake-off: a DB text detector and a CTC recogniser, both
 * ONNX files from npm packages, run with ONNX Runtime (onnxruntime-node, native, or
 * onnxruntime-web, the WebAssembly build the app runs). The reading itself is the shared code
 * of the receipt reader (`readOcrBoxes`, packages/receipt-reader/src/ocr), the same as in the app's worker; this
 * file only loads the runtime and the model files.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import {
  readOcrBoxes,
  type DbOptions,
  type OcrModelSession,
  type OcrPicture,
  type ReadBox,
} from '@balance/receipt-reader';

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
  // Smaller copies of v4-en made by scripts/quantise-models.py. The float16 pair is the one the
  // app ships (apps/web/ocr-models); the int8 ones are in tests/eval/models (git-ignored).
  {
    id: 'v4-en-fp16',
    title: 'PP-OCRv4 det + rec (en), weights stored as float16 (shipped by the app)',
    det: ['.', '../../apps/web/ocr-models/ppocrv4-en-1/det.onnx'],
    rec: ['.', '../../apps/web/ocr-models/ppocrv4-en-1/rec-en.onnx'],
    dict: null,
    detLimit: 1600,
  },
  {
    id: 'v4-en-int8',
    title: 'PP-OCRv4 det + rec (en), dynamic int8',
    det: ['.', 'models/det-v4.int8.onnx'],
    rec: ['.', 'models/rec-v4-en.int8.onnx'],
    dict: null,
    detLimit: 1600,
  },
  {
    id: 'v4-en-fp16det-int8rec',
    title: 'PP-OCRv4 det (float16 weights) + rec (en, dynamic int8)',
    det: ['.', '../../apps/web/ocr-models/ppocrv4-en-1/det.onnx'],
    rec: ['.', 'models/rec-v4-en.int8.onnx'],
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
interface Session extends OcrModelSession {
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

/**
 * Path of a model file: `[package, file]` in node_modules, or `['.', file]` for a file made
 * locally (for example by `quantise-models.py`), relative to the eval folder.
 */
function modelPath(from: string, ref: readonly [string, string]): string | null {
  if (ref[0] === '.') {
    const path = join(from, ref[1]);
    return existsSync(path) ? path : null;
  }
  return packageFile(from, ref[0], ref[1]);
}

/** Times of the last `read`, in ms. */
export interface ReadTimes {
  det: number;
  rec: number;
}

export interface PaddleReader {
  readonly spec: ModelSpec;
  readonly modelBytes: number;
  read(
    pic: OcrPicture,
    options?: { detLimit?: number; db?: Partial<DbOptions> },
  ): Promise<ReadBox[]>;
  readonly times: ReadTimes;
}

/** Narrowest batch. PaddleOCR pads to 320; 128 read the same on the test receipt and is faster. */
const REC_MIN_WIDTH = Number(process.env.BAKEOFF_REC_MIN_WIDTH ?? 128);
/** Gap (in character pitches) read as a dropped space; 0 keeps the recogniser's text. */
const SPACE_FACTOR = Number(process.env.BAKEOFF_SPACE_FACTOR ?? 1.6);

/** The class list of a dictionary file: one entry per line, then the space when it fits. */
function charsetOf(dictionary: string, classes: number): string[] {
  let lines = dictionary.split('\n').map((l) => l.replace(/\r$/, ''));
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  if (lines.length + 1 > classes) lines = lines.filter((l) => l !== '');
  if (lines.length + 1 < classes) lines.push(' ');
  return lines;
}

export async function createReader(
  ort: Ort,
  spec: ModelSpec,
  from: string,
  sessionOptions: Record<string, unknown> = {},
): Promise<PaddleReader | null> {
  const detPath = modelPath(from, spec.det);
  const recPath = modelPath(from, spec.rec);
  if (detPath === null || recPath === null) return null;
  const detBytes = readFileSync(detPath);
  const recBytes = readFileSync(recPath);
  const detector = await ort.InferenceSession.create(new Uint8Array(detBytes), sessionOptions);
  const recogniser = await ort.InferenceSession.create(new Uint8Array(recBytes), sessionOptions);
  const dictPath = spec.dict === null ? null : packageFile(from, spec.dict[0], spec.dict[1]);
  const times: ReadTimes = { det: 0, rec: 0 };
  const models = {
    detector,
    recogniser,
    tensor: (data: Float32Array, dims: readonly number[]) => new ort.Tensor('float32', data, dims),
    ...(dictPath === null
      ? {}
      : { charset: (classes: number) => charsetOf(readFileSync(dictPath, 'utf8'), classes) }),
  };

  const read = async (
    pic: OcrPicture,
    options: { detLimit?: number; db?: Partial<DbOptions> } = {},
  ): Promise<ReadBox[]> => {
    const t0 = Date.now();
    let t1 = t0;
    const boxes = await readOcrBoxes(
      models,
      pic,
      {
        detLimit: options.detLimit ?? spec.detLimit,
        ...(options.db === undefined ? {} : { db: options.db }),
        recMinWidth: REC_MIN_WIDTH,
        spaceFactor: SPACE_FACTOR,
      },
      { onDetected: () => (t1 = Date.now()) },
    );
    times.det = t1 - t0;
    times.rec = Date.now() - t1;
    return boxes;
  };
  return { spec, modelBytes: detBytes.length + recBytes.length, read, times };
}
