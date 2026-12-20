import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ATTACHMENT_SHA256_HEADER, PIN_GRANT_HEADER } from '@balance/schema';
import { downloadAttachment, uploadAttachment } from '../src/api/attachments';
import { ApiError } from '../src/api/client';
import { getDb } from '../src/db/store';
import { fetchPhoto } from '../src/features/attachments/photos';
import { fakePrepared, storedExpenseWithPhoto } from './attachments-support';
import { json, resetAll, TOKEN } from './helpers';
import { type WithDan, world } from './world';

const fetchMock = vi.fn<typeof fetch>();
let g: WithDan;

beforeEach(async () => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  g = await world().member('Dan', { joined: '2025-10-15' }).save();
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await resetAll();
});

const ID = '01900000-0000-7000-8000-000000000042';

describe('upload request', () => {
  it('PUTs the raw file with the type, the hash, and the auth headers, and no token in the URL', async () => {
    fetchMock.mockResolvedValue(json({ attachment_id: ID }, 201));
    const blob = new Blob(['bytes'], { type: 'image/webp' });
    await uploadAttachment({
      groupId: g.groupId,
      attachmentId: ID,
      auth: { token: TOKEN, grant: 'the-grant' },
      blob,
      mime: 'image/webp',
      sha256: 'a'.repeat(64),
    });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toBe(`/v1/groups/${g.groupId}/attachments/${ID}`);
    expect(String(url)).not.toContain(TOKEN);
    expect(init?.method).toBe('PUT');
    expect(init?.body).toBe(blob);
    expect(init?.headers).toMatchObject({
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'image/webp',
      [ATTACHMENT_SHA256_HEADER]: 'a'.repeat(64),
      [PIN_GRANT_HEADER]: 'the-grant',
    });
  });

  it('treats 200 as success too, since the same file again is a no-op', async () => {
    fetchMock.mockResolvedValue(json({}, 200));
    await expect(
      uploadAttachment({
        groupId: g.groupId,
        attachmentId: ID,
        auth: TOKEN,
        blob: new Blob(['x']),
        mime: 'image/jpeg',
        sha256: 'b'.repeat(64),
      }),
    ).resolves.toBeUndefined();
  });

  it('turns answers into ApiError with the code and Retry-After', async () => {
    const input = {
      groupId: g.groupId,
      attachmentId: ID,
      auth: TOKEN,
      blob: new Blob(['x']),
      mime: 'image/webp',
      sha256: 'c'.repeat(64),
    };
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 'rate_limited' } }), {
        status: 429,
        headers: { 'Retry-After': '30' },
      }),
    );
    const error = await uploadAttachment(input).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      kind: 'http',
      status: 429,
      code: 'rate_limited',
      retryAfterSeconds: 30,
    });

    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    expect(await uploadAttachment(input).catch((e: unknown) => e)).toMatchObject({
      kind: 'network',
    });

    fetchMock.mockResolvedValueOnce(json({ error: { code: 'quota_exceeded' } }, 413));
    expect(await uploadAttachment(input).catch((e: unknown) => e)).toMatchObject({
      status: 413,
      code: 'quota_exceeded',
    });
  });
});

describe('download and cache of photos of other devices', () => {
  it('downloads with headers, checks the hash, and stores the file with the group ID', async () => {
    const photo = await fakePrepared('remote');
    const { attachmentId, expenseId } = await storedExpenseWithPhoto(g, photo);
    const download = vi.fn(async () => photo.blob);

    const outcome = await fetchPhoto(
      {
        id: attachmentId,
        groupId: g.groupId,
        ownerId: expenseId,
        data: payloadOf(photo, expenseId),
      },
      { download },
    );

    expect(outcome).toBe('ready');
    const file = await getDb().blobs.get(attachmentId);
    expect(file).toMatchObject({ group_id: g.groupId, state: 'remote' });
    expect((await getDb().attachments.get(attachmentId))?.state).toBe('remote');
    expect(download).toHaveBeenCalledWith(g.groupId, attachmentId, { token: TOKEN, grant: null });
  });

  it('shows missing for a 404 and an error for any other failure or a wrong file', async () => {
    const photo = await fakePrepared('remote');
    const { attachmentId, expenseId } = await storedExpenseWithPhoto(g, photo);
    const ref = {
      id: attachmentId,
      groupId: g.groupId,
      ownerId: expenseId,
      data: payloadOf(photo, expenseId),
    };
    const notFound = async (): Promise<Blob> => {
      throw new ApiError('http', 404, 'not_found');
    };
    expect(await fetchPhoto(ref, { download: notFound })).toBe('missing');
    const down = async (): Promise<Blob> => {
      throw new ApiError('network', 0, 'network');
    };
    expect(await fetchPhoto(ref, { download: down })).toBe('error');
    const other = await fakePrepared('other');
    expect(await fetchPhoto(ref, { download: async () => other.blob })).toBe('error');
    expect(await getDb().blobs.get(attachmentId)).toBeUndefined();
  });

  it('downloadAttachment sends the token in a header, never in the URL', async () => {
    fetchMock.mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    await downloadAttachment(g.groupId, ID, { token: TOKEN, grant: null });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).not.toContain(TOKEN);
    expect(init?.headers).toMatchObject({ Authorization: `Bearer ${TOKEN}` });
    // No HTTP cache of the photo (S6): "Leave group" cannot clear it.
    expect(init?.cache).toBe('no-store');
    fetchMock.mockResolvedValue(json({ error: { code: 'not_found' } }, 404));
    expect(await downloadAttachment(g.groupId, ID, TOKEN).catch((e: unknown) => e)).toMatchObject({
      status: 404,
    });
  });
});

function payloadOf(photo: Awaited<ReturnType<typeof fakePrepared>>, ownerId: string) {
  return {
    owner_type: 'expense' as const,
    owner_id: ownerId as never,
    mime: photo.mime,
    bytes: photo.bytes,
    width: photo.width,
    height: photo.height,
    sha256: photo.sha256 as never,
  };
}
