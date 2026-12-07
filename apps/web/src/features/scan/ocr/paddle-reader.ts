import type { DeviceFacts, OcrEngine, OcrReader } from './engine';
import {
  PADDLE_DET_LIMIT,
  PADDLE_DET_LIMIT_LOW_MEMORY,
  PADDLE_LOW_MEMORY_GB,
} from './paddle-constants';
import { createPaddleEngine, paddleFileSet, type PaddleEngineDeps } from './paddle-engine';

/*
 * The PaddleOCR reader of the device (D33): PP-OCRv4 mobile models in ONNX Runtime Web. The first
 * entry of `readers.ts`, loaded by the same path as any other reader.
 */

/**
 * The detector side for a device, or null when it cannot run this reader. Pure. ONNX Runtime Web
 * needs WebAssembly SIMD. A device with `PADDLE_LOW_MEMORY_GB` or less reads a smaller picture
 * (`PADDLE_DET_LIMIT_LOW_MEMORY`). There is no plan below it: a device that cannot run that plan
 * gets no reading on the device (see paddle-constants.ts).
 */
export function paddleDetLimit(facts: DeviceFacts): number | null {
  if (!facts.simd) return null;
  const memory = facts.deviceMemory;
  return memory !== undefined && memory <= PADDLE_LOW_MEMORY_GB
    ? PADDLE_DET_LIMIT_LOW_MEMORY
    : PADDLE_DET_LIMIT;
}

/** The reader. `deps` are seams for tests. */
export function paddleReader(deps: Omit<PaddleEngineDeps, 'detLimit'> = {}): OcrReader {
  return {
    id: 'paddle',
    files: paddleFileSet,
    createEngine(facts): OcrEngine | null {
      const detLimit = paddleDetLimit(facts);
      return detLimit === null ? null : createPaddleEngine({ ...deps, detLimit });
    },
  };
}

/** The module export that `readers.ts` loads. */
export const reader: OcrReader = paddleReader();
