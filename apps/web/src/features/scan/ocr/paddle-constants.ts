// The PaddleOCR reader of the device: ONNX Runtime Web (MIT) and the PP-OCRv4 mobile detector and
// English recogniser (Apache-2.0), all from the app's own origin in a folder named by version.
// Imported by Node build files: no DOM.

/** The download checks the hash before a file goes into Cache Storage. */
export interface OcrAssetFile {
  readonly file: string;
  readonly bytes: number;
  readonly sha256: string;
}

/** A reader cache with this prefix that is not in use goes after a download. */
export const OCR_CACHE_PREFIX = 'balance-ocr-';

/** The build stops on another installed version, so an update always gets a new folder and cache. */
export const PADDLE_RUNTIME_VERSION = '1.31.1';

/** Change it with the model files, so a phone never mixes old and new files. */
export const PADDLE_MODEL_REVISION = 'ppocrv4-en-1';

export const PADDLE_VERSION = `${PADDLE_MODEL_REVISION}-ort${PADDLE_RUNTIME_VERSION}`;

export const PADDLE_BASE_PATH = `/ocr/${PADDLE_VERSION}`;

/** The dictionary of the recogniser is not a file: it is `EN_CHARSET` of the reader package. */
export const PADDLE_FILES = {
  /** ONNX Runtime Web, WebAssembly build with its loader inside. */
  runtime: {
    file: 'ort.wasm.bundle.min.mjs',
    bytes: 77_024,
    sha256: '51bd7168175767324ab0acfcfc4ca94a096a3826e3ebac9ccc4f195eb865f8dd',
  },
  /** It needs SIMD: a device without it cannot run this reader. */
  wasm: {
    file: 'ort-wasm-simd-threaded.wasm',
    bytes: 14_848_852,
    sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d',
  },
  /**
   * `ch_PP-OCRv4_det_infer.onnx` of `paddle-ocr-onnx-models` 0.2.0, weights stored as float16 by
   * tests/eval/scripts/quantise-models.py: it reads the same as the original at half the bytes.
   */
  detector: {
    file: 'det.onnx',
    bytes: 2_397_164,
    sha256: '7da94c726c6b77f0910401fafa6ade35f2be986107d242d39514a9ac047ddaa5',
  },
  /** `en_PP-OCRv4_rec.onnx`, float16 weights the same way. */
  recogniser: {
    file: 'rec-en.onnx',
    bytes: 3_859_503,
    sha256: '3ccc53181227c850e73d18c4baa1772e1a521e1bc3505abf90345e77612d88f8',
  },
} as const satisfies Record<string, OcrAssetFile>;

export const PADDLE_CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
};

export const PADDLE_CACHE_NAME = `${OCR_CACHE_PREFIX}${PADDLE_VERSION}`;

// Detector sides measured on the bake-off receipt (tests/eval/results/ocr-bakeoff.md): 1600 px
// gave 2 money fixes, 1280 px 3, 960 px 8. Nothing below 1280: a bad reading is worse than none.
export const PADDLE_DET_LIMIT = 1_600;
/** For `PADDLE_LOW_MEMORY_GB` or less: the detector's buffers grow with the square of the side. */
export const PADDLE_DET_LIMIT_LOW_MEMORY = 1_280;
export const PADDLE_LOW_MEMORY_GB = 4;

/** Most threads of ONNX Runtime when the page is cross-origin isolated (else 1). */
export const PADDLE_MAX_THREADS = 4;
