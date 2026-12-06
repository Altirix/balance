import { PADDLE_READING, RECEIPT_READINGS, type ReceiptReadingOptions } from '@balance/core';
import {
  SCAN_DEFAULT_ENGINE,
  SCAN_FEW_CORES,
  SCAN_LOW_MEMORY_GB,
  SCAN_PADDLE_MIN_MEMORY_GB,
  SCAN_READINGS,
} from './constants';
import type { OcrEngineKind } from './ocr/engine';
import { PADDLE_DET_LIMIT, PADDLE_DET_LIMIT_LOW_MEMORY } from './ocr/paddle-constants';

/** The facts of the device that the rule reads. Both are missing in some browsers. */
export interface DeviceFacts {
  hardwareConcurrency?: number;
  deviceMemory?: number;
}

/**
 * How many readings to make of each photo: `SCAN_READINGS`, or 1 on a device with 4 cores or
 * fewer, or 4 GB of memory or fewer. A fact the browser does not give counts for nothing. Pure.
 */
export function readingCount(facts: DeviceFacts, wanted: number = SCAN_READINGS): number {
  const { hardwareConcurrency: cores, deviceMemory: memory } = facts;
  if (cores !== undefined && cores <= SCAN_FEW_CORES) return 1;
  if (memory !== undefined && memory <= SCAN_LOW_MEMORY_GB) return 1;
  return Math.max(1, wanted);
}

/** `readingCount` for this browser. */
export function deviceReadingCount(): number {
  return readingCount(deviceFacts());
}

/** The facts of the device that pick the reader. */
export interface ReaderFacts extends DeviceFacts {
  /** True when the device runs WebAssembly SIMD (ONNX Runtime Web needs it). */
  simd: boolean;
}

/** Which reader a device uses, how many readings of each photo, and the detector side. */
export interface ReaderPlan {
  engine: OcrEngineKind;
  /** Readings of each photo (Tesseract only; PaddleOCR reads each photo once). */
  readings: number;
  /** Longest side of the PaddleOCR detector input (unused by Tesseract). */
  detLimit: number;
}

/**
 * The reader of a device. Pure. PaddleOCR (the default, `SCAN_DEFAULT_ENGINE`) reads each photo
 * once: on the bake-off receipt a second reading voted by `fuseReadings` made it worse (4 money
 * fixes instead of 2). A device without WebAssembly SIMD, or with `SCAN_PADDLE_MIN_MEMORY_GB` or
 * less, uses Tesseract with the readings of `readingCount`. A weak device (the rule of
 * `readingCount`: 4 cores or fewer, or 4 GB or less) still uses PaddleOCR: it runs one thread
 * either way (no cross-origin isolation), and its errors are fewer than Tesseract's at any of
 * the measured detector sides. With 4 GB or less the detector reads a smaller picture (1280 px:
 * 3 money fixes instead of 2, and less memory).
 */
export function readerPlan(
  facts: ReaderFacts,
  preferred: OcrEngineKind = SCAN_DEFAULT_ENGINE,
): ReaderPlan {
  const tesseract: ReaderPlan = {
    engine: 'tesseract',
    readings: readingCount(facts),
    detLimit: PADDLE_DET_LIMIT,
  };
  if (preferred === 'tesseract' || !facts.simd) return tesseract;
  const memory = facts.deviceMemory;
  if (memory !== undefined && memory <= SCAN_PADDLE_MIN_MEMORY_GB) return tesseract;
  const lowMemory = memory !== undefined && memory <= SCAN_LOW_MEMORY_GB;
  return {
    engine: 'paddle',
    readings: 1,
    detLimit: lowMemory ? PADDLE_DET_LIMIT_LOW_MEMORY : PADDLE_DET_LIMIT,
  };
}

/** The facts of this browser (a missing one counts for nothing). */
export function deviceFacts(): DeviceFacts {
  const nav = navigator as Navigator & { deviceMemory?: number };
  return {
    ...(nav.hardwareConcurrency === undefined
      ? {}
      : { hardwareConcurrency: nav.hardwareConcurrency }),
    ...(nav.deviceMemory === undefined ? {} : { deviceMemory: nav.deviceMemory }),
  };
}

/**
 * The preparations of a photo for an engine: PaddleOCR reads the straightened grey with no
 * threshold once (`PADDLE_READING`); Tesseract reads up to `count` of `RECEIPT_READINGS`.
 */
export function readingsFor(
  engine: OcrEngineKind,
  count: number,
): readonly ReceiptReadingOptions[] {
  if (engine === 'paddle') return [PADDLE_READING];
  return RECEIPT_READINGS.slice(0, Math.max(1, Math.min(RECEIPT_READINGS.length, count)));
}
