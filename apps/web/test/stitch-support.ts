import type { OcrPage } from '@balance/receipt-reader';
import { vi } from 'vitest';
import {
  syntheticPages,
  TRUTH,
} from '../../../packages/receipt-reader/test/fixtures/uk-warehouse-pages';
import type { PreparedImage } from '../src/features/attachments/image';
import { type OcrEngine } from '../src/features/scan/ocr/device';
import { OcrError } from '../src/features/scan/failure';
import type { StitchDeps } from '../src/features/scan/stitch/run';

/** The 7 synthetic OCR pages of the UK warehouse receipt, and the truth they come from. */
export const WAREHOUSE_PAGES: readonly OcrPage[] = syntheticPages();
export const WAREHOUSE_TRUTH = TRUTH;

/** A picked "photo" whose bytes are its index: the fakes below read it back. */
export function fakePhoto(index: number): File {
  return new File([String(index)], `photo-${index}.jpg`, { type: 'image/jpeg' });
}

export interface FakeReader {
  deps: StitchDeps;
  /** Photo indexes in the order the reader read them. */
  recognized: number[];
  release: ReturnType<typeof vi.fn>;
  terminate: ReturnType<typeof vi.fn>;
}

/**
 * A reader with no browser: the image steps pass the photo index along, and the engine answers
 * with the page of that index. `fail` names photos whose read throws an engine error.
 */
export function fakeReader(
  pages: readonly OcrPage[],
  options: {
    fail?: Readonly<Record<number, OcrError['code']>>;
    onRecognize?: (n: number) => void;
  } = {},
): FakeReader {
  const recognized: number[] = [];
  const release = vi.fn();
  const terminate = vi.fn(() => Promise.resolve());
  let current = '0';
  const engine: OcrEngine = {
    id: 'fake',
    alive: false,
    terminate,
    async recognize(image) {
      const index = Number(await image.text());
      recognized.push(index);
      options.onRecognize?.(recognized.length);
      const code = options.fail?.[index];
      if (code !== undefined) throw new OcrError(code);
      return pages[index] ?? { lines: [] };
    },
  };
  const deps: StitchDeps = {
    engine,
    isCached: () => Promise.resolve(true),
    online: () => true,
    yieldToUi: () => Promise.resolve(),
    prepare: async (file): Promise<PreparedImage> => ({
      blob: file,
      width: 4,
      height: 4,
      bytes: file.size,
      mime: 'image/webp',
      sha256: '0'.repeat(64),
    }),
    decode: async (image) => {
      const index = await image.text();
      current = index;
      const rgba = new Uint8ClampedArray(4 * 4 * 4).fill(255);
      return { rgba, width: 4, height: 4, release: () => release(index) };
    },
    // The picture is tiny: the photo index is what the engine needs.
    encode: () => Promise.resolve(new Blob([current])),
  };
  return { deps, recognized, release, terminate };
}
