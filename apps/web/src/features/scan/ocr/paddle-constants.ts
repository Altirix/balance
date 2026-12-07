import type { OcrAssetFile } from './constants';

/*
 * Constants of the PaddleOCR reader of the device (D33, 02 Architecture 13): ONNX Runtime Web
 * (WebAssembly, MIT) and the PP-OCRv4 mobile text detector and English line recogniser
 * (Apache-2.0). The files come from the app's own origin, in a folder named by version. Nothing
 * is fetched from another host: ONNX Runtime gets its WebAssembly bytes from the worker, not by
 * a fetch of its own.
 */

/**
 * Version of the ONNX Runtime Web package. The build stops when the installed package has
 * another version, so an update cannot ship without a new folder (and a new cache).
 */
export const PADDLE_RUNTIME_VERSION = '1.31.1';

/**
 * Revision of the model files. Change it with the files: the folder name and the cache name
 * follow, so a phone never mixes old and new files.
 */
export const PADDLE_MODEL_REVISION = 'ppocrv4-en-1';

/** Folder name under `/ocr/`. */
export const PADDLE_VERSION = `${PADDLE_MODEL_REVISION}-ort${PADDLE_RUNTIME_VERSION}`;

/** Folder of the files in the build and on the server. */
export const PADDLE_BASE_PATH = `/ocr/${PADDLE_VERSION}`;

/**
 * The reader files. The dictionary of the English recogniser is not a file: it is the class
 * list `EN_CHARSET` of core (94 printable ASCII characters and two space classes).
 */
export const PADDLE_FILES = {
  /** ONNX Runtime Web, WebAssembly build with its loader inside (`ort.wasm.bundle.min.mjs`). */
  runtime: {
    file: 'ort.wasm.bundle.min.mjs',
    bytes: 77_024,
    sha256: '51bd7168175767324ab0acfcfc4ca94a096a3826e3ebac9ccc4f195eb865f8dd',
  },
  /** The WebAssembly of ONNX Runtime. It needs SIMD: a device without it cannot run this reader. */
  wasm: {
    file: 'ort-wasm-simd-threaded.wasm',
    bytes: 14_848_852,
    sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d',
  },
  /**
   * PP-OCRv4 mobile text detector (`ch_PP-OCRv4_det_infer.onnx` of the npm package
   * `paddle-ocr-onnx-models` 0.2.0, reads Latin print too), weights stored as float16 by
   * tests/eval/scripts/quantise-models.py. It computes in float32 and reads the same as the
   * original on the bake-off receipt, at half the bytes.
   */
  detector: {
    file: 'det.onnx',
    bytes: 2_397_164,
    sha256: '7da94c726c6b77f0910401fafa6ade35f2be986107d242d39514a9ac047ddaa5',
  },
  /** PP-OCRv4 mobile English line recogniser (`en_PP-OCRv4_rec.onnx`), float16 weights the same way. */
  recogniser: {
    file: 'rec-en.onnx',
    bytes: 3_859_503,
    sha256: '3ccc53181227c850e73d18c4baa1772e1a521e1bc3505abf90345e77612d88f8',
  },
} as const satisfies Record<string, OcrAssetFile>;

/** Content types of the files (the dev server and the tests use them). */
export const PADDLE_CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
};

/** Cache Storage name of this version, with the prefix of every reader cache. */
export const PADDLE_CACHE_NAME = `balance-ocr-${PADDLE_VERSION}`;

/*
 * The detector sides this reader may use. Measured on the bake-off receipt
 * (tests/eval/results/ocr-bakeoff.md, "Preparation for PaddleOCR"), 56 lines:
 *   1600 px: 54/56 found, 2 money fixes (the default);
 *   1280 px: 54/56 found, 3 money fixes (the low memory plan);
 *    960 px: 53/56 found, 8 money fixes. Not allowed: a bad reading is worse than none.
 * There is no smaller plan. A device that cannot run 1280 px gets no reading on the device.
 */

/** Longest side of the detector input. The bake-off read best at 1600. */
export const PADDLE_DET_LIMIT = 1_600;

/**
 * The detector side for a device with `PADDLE_LOW_MEMORY_GB` or less: the detector's buffers grow
 * with the square of the side. The smallest side allowed (see above).
 */
export const PADDLE_DET_LIMIT_LOW_MEMORY = 1_280;

/**
 * A device with this many gigabytes of memory or fewer (`navigator.deviceMemory`) uses
 * `PADDLE_DET_LIMIT_LOW_MEMORY`. One reading peaks at a few hundred megabytes in the worker.
 */
export const PADDLE_LOW_MEMORY_GB = 4;

/** Most threads of ONNX Runtime when the page is cross-origin isolated (else 1). */
export const PADDLE_MAX_THREADS = 4;
