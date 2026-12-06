import { describe, expect, it } from 'vitest';
import { PADDLE_READING, RECEIPT_READINGS } from '@balance/core';
import {
  SCAN_DEFAULT_ENGINE,
  SCAN_PADDLE_MIN_MEMORY_GB,
  SCAN_READINGS,
} from '../src/features/scan/constants';
import {
  PADDLE_DET_LIMIT,
  PADDLE_DET_LIMIT_LOW_MEMORY,
} from '../src/features/scan/ocr/paddle-constants';
import { readerPlan, readingCount, readingsFor } from '../src/features/scan/readings';

describe('how many readings of each photo', () => {
  it('reads twice on a device with room', () => {
    expect(SCAN_READINGS).toBe(2);
    expect(readingCount({ hardwareConcurrency: 8, deviceMemory: 8 })).toBe(2);
    expect(readingCount({ hardwareConcurrency: 6 })).toBe(2);
  });

  it('reads once with 4 cores or fewer', () => {
    expect(readingCount({ hardwareConcurrency: 4, deviceMemory: 8 })).toBe(1);
    expect(readingCount({ hardwareConcurrency: 2 })).toBe(1);
    expect(readingCount({ hardwareConcurrency: 5 })).toBe(2);
  });

  it('reads once with 4 GB of memory or less', () => {
    expect(readingCount({ hardwareConcurrency: 8, deviceMemory: 4 })).toBe(1);
    expect(readingCount({ deviceMemory: 0.5 })).toBe(1);
    expect(readingCount({ deviceMemory: 8 })).toBe(2);
  });

  it('counts a fact the browser does not give for nothing, and never gives less than one', () => {
    expect(readingCount({})).toBe(2);
    expect(readingCount({}, 3)).toBe(3);
    expect(readingCount({ hardwareConcurrency: 2 }, 3)).toBe(1);
    expect(readingCount({}, 0)).toBe(1);
  });
});

describe('which reader a device uses', () => {
  const strong = { simd: true, hardwareConcurrency: 8, deviceMemory: 8 };

  it('uses PaddleOCR by default, once per photo, with the full detector side', () => {
    expect(SCAN_DEFAULT_ENGINE).toBe('paddle');
    expect(readerPlan(strong)).toEqual({
      engine: 'paddle',
      readings: 1,
      detLimit: PADDLE_DET_LIMIT,
    });
    // Facts the browser does not give count for nothing.
    expect(readerPlan({ simd: true }).engine).toBe('paddle');
  });

  it('keeps PaddleOCR on a weak device, with a smaller detector input at 4 GB or less', () => {
    expect(readerPlan({ simd: true, hardwareConcurrency: 4, deviceMemory: 8 })).toMatchObject({
      engine: 'paddle',
      detLimit: PADDLE_DET_LIMIT,
    });
    expect(readerPlan({ simd: true, deviceMemory: 4 })).toMatchObject({
      engine: 'paddle',
      readings: 1,
      detLimit: PADDLE_DET_LIMIT_LOW_MEMORY,
    });
  });

  it('uses Tesseract without WebAssembly SIMD or with 2 GB or less, with its own readings', () => {
    expect(readerPlan({ ...strong, simd: false })).toEqual({
      engine: 'tesseract',
      readings: 2,
      detLimit: PADDLE_DET_LIMIT,
    });
    expect(readerPlan({ simd: true, deviceMemory: SCAN_PADDLE_MIN_MEMORY_GB })).toMatchObject({
      engine: 'tesseract',
      readings: 1,
    });
    expect(readerPlan(strong, 'tesseract').engine).toBe('tesseract');
  });

  it('prepares one grey picture for PaddleOCR and the voting readings for Tesseract', () => {
    expect(readingsFor('paddle', 3)).toEqual([PADDLE_READING]);
    expect(PADDLE_READING.threshold).toBeNull();
    expect(readingsFor('tesseract', 2)).toEqual(RECEIPT_READINGS.slice(0, 2));
    expect(readingsFor('tesseract', 0)).toHaveLength(1);
    expect(readingsFor('tesseract', 9)).toHaveLength(RECEIPT_READINGS.length);
  });
});
