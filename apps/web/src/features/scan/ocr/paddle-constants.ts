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
  /** The WebAssembly of ONNX Runtime. It needs SIMD; a device without it uses Tesseract. */
  wasm: {
    file: 'ort-wasm-simd-threaded.wasm',
    bytes: 14_848_852,
    sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d',
  },
  /** PP-OCRv4 mobile text detector (`ch_PP-OCRv4_det_infer.onnx`, reads Latin print too). */
  detector: {
    file: 'det.onnx',
    bytes: 4_745_517,
    sha256: 'd2a7720d45a54257208b1e13e36a8479894cb74155a5efe29462512d42f49da9',
  },
  /** PP-OCRv4 mobile English line recogniser (`en_PP-OCRv4_rec.onnx`). */
  recogniser: {
    file: 'rec-en.onnx',
    bytes: 7_666_529,
    sha256: '870d81b658bb0ba59ae4a2aecf21f879e4921002be29d208cdcdb977af6e0959',
  },
} as const satisfies Record<string, OcrAssetFile>;

/** Content types of the files (the dev server and the tests use them). */
export const PADDLE_CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
};

/** Cache Storage name of this version. It shares the prefix of the Tesseract cache. */
export const PADDLE_CACHE_NAME = `balance-ocr-${PADDLE_VERSION}`;

/** Longest side of the detector input. The bake-off read best at 1600 (see the eval package). */
export const PADDLE_DET_LIMIT = 1_600;

/**
 * A smaller detector input for a device with little memory: the detector's buffers grow with
 * the square of the side.
 */
export const PADDLE_DET_LIMIT_LOW_MEMORY = 1_280;

/** Most threads of ONNX Runtime when the page is cross-origin isolated (else 1). */
export const PADDLE_MAX_THREADS = 4;
