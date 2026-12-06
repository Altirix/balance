import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareImage } from '../src/features/attachments/image';
import { sentImages, type ScanLimits } from '../src/features/scan/run';

/*
 * The photos of a server scan can go to a third-party reader, so they must leave the device
 * through the same re-encode as attachments, which strips every metadata block and checks the
 * result (02 Architecture 13.5, 06 Privacy). `sentImages` is also what the viewer shows.
 */

vi.mock('../src/features/attachments/image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/attachments/image')>()),
  prepareImage: vi.fn(),
}));

const prepare = vi.mocked(prepareImage);

const LIMITS: ScanLimits = {
  enabled: true,
  max_image_bytes: 2_000_000,
  max_image_side: 4096,
  scans_per_group_per_day: 20,
  max_photos: 4,
  max_total_image_bytes: 8_000_000,
};

beforeEach(() => {
  prepare.mockReset().mockImplementation((file) =>
    Promise.resolve({
      blob: new Blob(['clean'], { type: 'image/jpeg' }),
      mime: 'image/jpeg',
      width: 1000,
      height: 2000,
      bytes: 5,
      sha256: `sha-${String(file.size)}`,
    }),
  );
});

describe('the photos a server scan sends', () => {
  it('re-encodes one photo with the attachment pipeline and sends only its output', async () => {
    const raw = new Blob(['raw photo with exif'], { type: 'image/jpeg' });
    const out = await sentImages([raw], LIMITS);
    expect(prepare).toHaveBeenCalledWith(raw, expect.objectContaining({ maxSide: 2048 }));
    expect(out.uploads).toHaveLength(1);
    expect(out.uploads[0]?.blob).not.toBe(raw);
    expect(await out.uploads[0]?.blob.text()).toBe('clean');
  });

  it('gives the size the pipeline made, so the viewer needs no decode to learn it', async () => {
    const out = await sentImages([new Blob(['a']), new Blob(['bb'])], LIMITS);
    expect(out.uploads.map((u) => [u.width, u.height])).toEqual([
      [1000, 2000],
      [1000, 2000],
    ]);
  });

  it('re-encodes every photo of a long receipt the same way', async () => {
    const raws = [new Blob(['a']), new Blob(['bb']), new Blob(['ccc'])];
    const out = await sentImages(raws, LIMITS);
    for (const raw of raws) expect(prepare).toHaveBeenCalledWith(raw, expect.anything());
    expect(out.uploads.map((u) => raws.includes(u.blob))).toEqual([false, false, false]);
  });
});
