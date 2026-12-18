import { MAX_PDF_ATTACHMENT_BYTES } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadAttachment } from '../src/api/attachments';
import { ApiError } from '../src/api/client';
import { TOKEN } from './helpers';

/*
 * Downloads of attachment files (0.6 security review): the body of a reply that is longer than
 * any attachment is never read into memory, whatever the server says about it.
 */

const fetchMock = vi.fn<typeof fetch>();
const GROUP = '01900000-0000-7000-8000-000000000001';
const ID = '01900000-0000-7000-8000-000000000042';

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** A streamed body of `chunks` blocks of `size` bytes, counting the blocks that were pulled. */
function streamed(chunks: number, size: number) {
  let pulled = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulled === chunks) return controller.close();
      pulled += 1;
      controller.enqueue(new Uint8Array(size));
    },
  });
  return { body, pulled: () => pulled };
}

async function refusalOf(promise: Promise<unknown>): Promise<ApiError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  if (!(error instanceof ApiError)) throw new Error('Expected an ApiError');
  return error;
}

describe('attachment download size', () => {
  it('stops reading a body that streams past the largest attachment', async () => {
    const chunk = 1024 * 1024;
    const stream = streamed(1000, chunk);
    fetchMock.mockResolvedValue(
      new Response(stream.body, { headers: { 'Content-Type': 'image/webp' } }),
    );

    const error = await refusalOf(downloadAttachment(GROUP, ID, TOKEN));

    expect(error.kind).toBe('response');
    expect(stream.pulled()).toBeLessThan(MAX_PDF_ATTACHMENT_BYTES / chunk + 3);
  });

  it('refuses a reply whose Content-Length is over the limit before reading it', async () => {
    const stream = streamed(1, 10);
    fetchMock.mockResolvedValue(
      new Response(stream.body, {
        headers: { 'Content-Length': String(MAX_PDF_ATTACHMENT_BYTES + 1) },
      }),
    );

    const error = await refusalOf(downloadAttachment(GROUP, ID, TOKEN));

    expect(error.kind).toBe('response');
  });

  it('gives a file within the limit with the type the server sent', async () => {
    const bytes = new Uint8Array(MAX_PDF_ATTACHMENT_BYTES).fill(7);
    fetchMock.mockResolvedValue(
      new Response(bytes, { headers: { 'Content-Type': 'application/pdf' } }),
    );

    const blob = await downloadAttachment(GROUP, ID, TOKEN);

    expect(blob.type).toBe('application/pdf');
    expect(blob.size).toBe(MAX_PDF_ATTACHMENT_BYTES);
    expect(new Uint8Array(await blob.arrayBuffer())[0]).toBe(7);
  });

  it('reports a body that breaks off as a network error', async () => {
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new TypeError('connection reset'));
      },
    });
    fetchMock.mockResolvedValue(new Response(body));

    const error = await refusalOf(downloadAttachment(GROUP, ID, TOKEN));

    expect(error.kind).toBe('network');
  });
});
