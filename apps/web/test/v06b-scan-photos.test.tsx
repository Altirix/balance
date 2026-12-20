import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newId } from '@balance/schema';
import { fetchPhoto, type RemotePhoto } from '../src/features/attachments/photos';
import { joinPreview } from '../src/features/scan/camera/preview';
import { en } from '../src/i18n/en';
import { usePhotoFile } from '../src/screens/attachments/usePhotoFile';
import { CameraReview } from '../src/screens/scan/CameraReview';
import { keyed, textKey } from '../src/screens/scan/scan-screen';
import { resetAll } from './helpers';

/*
 * Pass 2 of 0.6 (scan and photos): a fetch or a preview that throws ends in its failed state,
 * never in a load that goes on for ever, and the keys of text lists.
 */

vi.mock('../src/features/attachments/photos', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/attachments/photos')>()),
  fetchPhoto: vi.fn(),
}));
vi.mock('../src/features/scan/camera/preview', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/scan/camera/preview')>()),
  joinPreview: vi.fn(),
}));

afterEach(async () => {
  vi.restoreAllMocks();
  vi.mocked(fetchPhoto).mockReset();
  vi.mocked(joinPreview).mockReset();
  await resetAll();
});

/** A photo of another device: this one does not hold its file. */
function remotePhoto(): RemotePhoto {
  const ownerId = newId();
  return {
    id: newId(),
    groupId: newId(),
    ownerId,
    data: {
      owner_type: 'expense',
      owner_id: ownerId,
      mime: 'image/webp',
      bytes: 1000,
      width: 100,
      height: 200,
      sha256: 'a'.repeat(64),
    },
  };
}

function PhotoStatus({ photo }: { photo: RemotePhoto }) {
  const { file } = usePhotoFile(photo, true);
  return <p data-testid="photo-status">{file.status}</p>;
}

describe('the file of a photo of another device', () => {
  it('shows a failed load when the fetch throws, so Try again is offered', async () => {
    vi.mocked(fetchPhoto).mockRejectedValue(new Error('the local store refused the file'));

    render(<PhotoStatus photo={remotePhoto()} />);

    expect(await screen.findByText('error')).toBeInTheDocument();
  });

  it('shows the photo as missing when the server no longer has it', async () => {
    vi.mocked(fetchPhoto).mockResolvedValue('missing');

    render(<PhotoStatus photo={remotePhoto()} />);

    expect(await screen.findByText('missing')).toBeInTheDocument();
  });
});

describe('the joined preview of the receipt camera', () => {
  const piece = {
    id: 'p1',
    still: new Blob(['still'], { type: 'image/jpeg' }),
    preview: new Blob(['preview'], { type: 'image/jpeg' }),
    advance: null,
    profile: null,
  };
  const noop = () => undefined;

  it('says it cannot be drawn when drawing it throws', async () => {
    // The thumbnails of the photos need URLs; the test DOM makes none of its own.
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview');
    vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined);
    vi.mocked(joinPreview).mockRejectedValue(new Error('no bitmap of the preview'));

    render(
      <CameraReview
        pieces={[piece]}
        max={5}
        notice={null}
        onRead={noop}
        onMore={noop}
        onRetake={noop}
        onRemove={noop}
        onCancel={noop}
      />,
    );

    expect(await screen.findByText(en.scan.camera.review.previewNone)).toBeVisible();
  });
});

describe('the keys of a list of texts', () => {
  it('gives the same text twice two keys', () => {
    const keys = keyed(['Tax read from the total', 'Tax read from the total'], textKey).map(
      (k) => k.key,
    );

    expect(new Set(keys).size).toBe(2);
  });

  it('keeps each text with its own key, in order', () => {
    const list = keyed(['a', 'b'], textKey);

    expect(list).toEqual([
      { key: 'a', item: 'a' },
      { key: 'b', item: 'b' },
    ]);
  });
});
