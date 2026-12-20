import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import {
  ATTACHMENT_SHA256_HEADER,
  AttachmentUploadResponse,
  MAX_ATTACHMENT_BYTES,
  MAX_PDF_ATTACHMENT_BYTES,
  newId,
} from '@balance/schema';
import type { Hono } from 'hono';
import { hashGroupToken, newGroupToken } from '../../src/auth/token';
import { attachmentObjects, groups } from '../../src/db/schema/index';
import { objectKey } from '../../src/storage/keys';
import { createMemoryStorage, type MemoryStorage } from '../../src/storage/memory';
import { StorageError, type ObjectStorage } from '../../src/storage/types';
import * as f from '../attachments/fixtures';
import { openTestDb, type TestDb } from '../db/helpers';
import {
  createGroup,
  errorCode,
  limitsWith,
  makeApp,
  oneMember,
  push,
  socket,
  type Group,
} from '../security/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';
import type { LimitsConfig } from '../../src/config';

const UNAUTHORIZED = {
  error: { code: 'unauthorized', message: 'Missing or invalid group token.' },
};

let t: TestDb;
let storage: MemoryStorage;
let app: Hono;

function build(
  limits: LimitsConfig = PERMISSIVE_TEST_LIMITS,
  store: ObjectStorage = storage,
): Hono {
  return makeApp(t, limits, { storage: store });
}

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(async () => {
  t = await openTestDb();
  storage = createMemoryStorage();
  app = build();
});

interface PutOptions {
  type?: string | null;
  sha?: string | null;
  token?: string;
  grant?: string;
  groupInPath?: string;
  headers?: Record<string, string>;
  body?: RequestInit['body'];
}

function put(a: Hono, g: Group, attId: string, bytes: Uint8Array, o: PutOptions = {}) {
  const headers: Record<string, string> = { authorization: `Bearer ${o.token ?? g.token}` };
  if (o.type !== null) headers['content-type'] = o.type ?? 'image/webp';
  if (o.sha !== null) headers[ATTACHMENT_SHA256_HEADER] = o.sha ?? f.sha256(bytes);
  if (o.grant !== undefined) headers['x-pin-grant'] = o.grant;
  return a.request(`/v1/groups/${o.groupInPath ?? g.id}/attachments/${attId}`, {
    method: 'PUT',
    headers: { ...headers, ...o.headers },
    body: o.body === undefined ? bytes : o.body,
    ...(o.body instanceof ReadableStream ? { duplex: 'half' } : {}),
  } as RequestInit);
}

function get(
  a: Hono,
  g: Group,
  attId: string,
  o: Pick<PutOptions, 'token' | 'grant' | 'groupInPath'> = {},
) {
  const headers: Record<string, string> = { authorization: `Bearer ${o.token ?? g.token}` };
  if (o.grant !== undefined) headers['x-pin-grant'] = o.grant;
  return a.request(`/v1/groups/${o.groupInPath ?? g.id}/attachments/${attId}`, { headers });
}

async function rows(groupId?: string) {
  const all = await t.db.select().from(attachmentObjects);
  return groupId === undefined ? all : all.filter((r) => r.groupId === groupId);
}

/** A valid WebP of exactly `size` bytes (`size` must be even and at least 40). */
const bigWebp = (size: number): Uint8Array => f.webp(800, 600, size - 30);

/** A body of `size` bytes that starts like a WebP. Only for tests that refuse it by size. */
function oversized(size: number): Uint8Array {
  const out = new Uint8Array(size);
  out.set(f.webp());
  return out;
}

describe('upload: happy path', () => {
  it('stores a WebP, answers 201 with its facts, and writes the ledger row', async () => {
    const g = await createGroup(app);
    const id = newId();
    const file = f.webp(1200, 900);
    const res = await put(app, g, id, file);
    expect(res.status).toBe(201);
    expect(AttachmentUploadResponse.parse(await res.json())).toEqual({
      attachment_id: id,
      mime: 'image/webp',
      bytes: file.length,
      width: 1200,
      height: 900,
      sha256: f.sha256(file),
    });
    // The key is built from the two IDs only.
    expect(storage.keys()).toEqual([`${g.id}/${id}`]);
    expect(await storage.head(`${g.id}/${id}`)).toEqual({
      bytes: file.length,
      contentType: 'image/webp',
    });
    const [row] = await rows(g.id);
    expect(row).toMatchObject({
      attachmentId: id,
      bytes: file.length,
      mime: 'image/webp',
      width: 1200,
      height: 900,
    });
    expect(Buffer.from(row!.sha256).toString('hex')).toBe(f.sha256(file));
  });

  it('stores a JPEG', async () => {
    const g = await createGroup(app);
    const id = newId();
    const file = f.jpeg(1600, 1600);
    const res = await put(app, g, id, file, { type: 'image/jpeg' });
    expect(res.status).toBe(201);
    expect(((await res.json()) as { width: number }).width).toBe(1600);
  });

  it('accepts a type with parameters and a different letter case', async () => {
    const g = await createGroup(app);
    const res = await put(app, g, newId(), f.webp(), { type: 'Image/WebP; charset=binary' });
    expect(res.status).toBe(201);
  });

  it('accepts a file above the JSON body limit, up to MAX_ATTACHMENT_BYTES', async () => {
    const g = await createGroup(app);
    const file = bigWebp(MAX_ATTACHMENT_BYTES);
    expect(file.length).toBe(MAX_ATTACHMENT_BYTES);
    expect((await put(app, g, newId(), file)).status).toBe(201);
  });
});

describe('upload: validation', () => {
  it('refuses another content type with 415 and stores nothing', async () => {
    const g = await createGroup(app);
    for (const type of [
      'image/png',
      'image/gif',
      'image/svg+xml',
      'text/html',
      'application/octet-stream',
      null,
    ]) {
      const res = await put(app, g, newId(), f.webp(), { type });
      expect(res.status, String(type)).toBe(415);
      expect(await errorCode(res)).toBe('unsupported_media_type');
    }
    expect(storage.keys()).toEqual([]);
    expect(await rows()).toEqual([]);
  });

  it('refuses bytes that do not match the declared type (magic bytes)', async () => {
    const g = await createGroup(app);
    const cases: Array<[Uint8Array, string]> = [
      [f.jpeg(), 'image/webp'],
      [f.webp(), 'image/jpeg'],
      [new TextEncoder().encode('<script>alert(1)</script>'), 'image/webp'],
      [new TextEncoder().encode('\x89PNG\r\n\x1a\n' + 'x'.repeat(40)), 'image/jpeg'],
      [new Uint8Array(0), 'image/webp'],
    ];
    for (const [bytes, type] of cases) {
      const res = await put(app, g, newId(), bytes, { type });
      expect(res.status).toBe(422);
      expect(await errorCode(res)).toBe('attachment_invalid');
    }
    expect(storage.keys()).toEqual([]);
  });

  it('refuses a file that is cut off', async () => {
    const g = await createGroup(app);
    const file = f.webp();
    const res = await put(app, g, newId(), file.subarray(0, file.length - 8));
    expect(res.status).toBe(422);
    expect(await errorCode(res)).toBe('attachment_invalid');
  });

  it('refuses a hash that is not the one declared, and a missing or bad hash header', async () => {
    const g = await createGroup(app);
    const res = await put(app, g, newId(), f.webp(), { sha: 'a'.repeat(64) });
    expect(res.status).toBe(422);
    expect(await errorCode(res)).toBe('attachment_hash_mismatch');
    for (const sha of [null, 'A'.repeat(64), 'abc', 'g'.repeat(64)]) {
      const bad = await put(app, g, newId(), f.webp(), { sha });
      expect(bad.status).toBe(400);
      expect(await errorCode(bad)).toBe('invalid_request');
    }
    expect(await rows()).toEqual([]);
  });

  it('refuses an attachment ID that is not a UUIDv7', async () => {
    const g = await createGroup(app);
    for (const id of [
      'abc',
      '../x',
      '00000000-0000-4000-8000-000000000000',
      newId().toUpperCase(),
    ]) {
      const res = await put(app, g, encodeURIComponent(id), f.webp());
      expect(res.status, id).toBe(400);
    }
  });

  it.each([
    ['webp EXIF', f.webpWithExif(), 'image/webp'],
    ['webp XMP', f.webpWithXmp(), 'image/webp'],
    ['webp ICC', f.webpWithIcc(), 'image/webp'],
    ['jpeg EXIF', f.jpegWithExif(), 'image/jpeg'],
    ['jpeg XMP', f.jpegWithXmp(), 'image/jpeg'],
    ['jpeg ICC', f.jpegWithIcc(), 'image/jpeg'],
    ['jpeg comment', f.jpegWithComment(), 'image/jpeg'],
    [
      'jpeg trailing data',
      f.jpeg(100, 100, { trailing: new Uint8Array([1, 2, 3, 4]) }),
      'image/jpeg',
    ],
  ])('refuses a file with metadata: %s', async (_name, bytes, type) => {
    const g = await createGroup(app);
    const res = await put(app, g, newId(), bytes, { type });
    expect(res.status).toBe(422);
    expect(await errorCode(res)).toBe('attachment_has_metadata');
    expect(storage.keys()).toEqual([]);
    expect(await rows()).toEqual([]);
  });

  it('refuses a picture over the size limits, and accepts one at them', async () => {
    const g = await createGroup(app);
    for (const [bytes, type] of [
      // Both sides over 1600: a photo is never stored this big.
      [f.webp(1601, 1601), 'image/webp'],
      [f.jpeg(1601, 2000), 'image/jpeg'],
      // A tall receipt picture over the long side, or over the pixel count.
      [f.webp(600, 12_001), 'image/webp'],
      [f.jpeg(1600, 6401), 'image/jpeg'],
      [f.webpLossless(12_001, 10), 'image/webp'],
    ] as const) {
      const res = await put(app, g, newId(), bytes, { type });
      expect(res.status).toBe(422);
      expect(await errorCode(res)).toBe('attachment_dimensions');
    }
    expect((await put(app, g, newId(), f.webp(1600, 1600))).status).toBe(201);
    // A long receipt kept as one picture.
    const tall = await put(app, g, newId(), f.webp(1600, 6400));
    expect(tall.status).toBe(201);
    expect(await tall.json()).toMatchObject({ width: 1600, height: 6400 });
    expect((await put(app, g, newId(), f.jpeg(600, 12_000), { type: 'image/jpeg' })).status).toBe(
      201,
    );
    // A zero size is a broken file, not a big one.
    const zero = await put(app, g, newId(), f.jpeg(0, 10), { type: 'image/jpeg' });
    expect(zero.status).toBe(422);
    expect(await errorCode(zero)).toBe('attachment_invalid');
  });
});

describe('upload: size is enforced while streaming', () => {
  const over = MAX_ATTACHMENT_BYTES + 1;

  it('refuses a body over the limit that has a Content-Length', async () => {
    const g = await createGroup(app);
    const res = await put(app, g, newId(), oversized(over));
    expect(res.status).toBe(413);
    expect(await errorCode(res)).toBe('attachment_too_large');
    expect(storage.keys()).toEqual([]);
  });

  it('refuses a body over the limit when Content-Length lies (says it is small)', async () => {
    const g = await createGroup(app);
    const res = await put(app, g, newId(), oversized(over), {
      headers: { 'content-length': '200' },
    });
    expect(res.status).toBe(413);
    expect(await errorCode(res)).toBe('attachment_too_large');
  });

  it('refuses a streamed body with no Content-Length, and stops reading early', async () => {
    const g = await createGroup(app);
    let pulled = 0;
    const chunk = new Uint8Array(64 * 1024);
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += chunk.length;
        controller.enqueue(chunk);
        if (pulled > 100 * 1024 * 1024) controller.close(); // would be 100 MiB
      },
    });
    const res = await put(app, g, newId(), chunk, { body, sha: 'a'.repeat(64) });
    expect(res.status).toBe(413);
    expect(await errorCode(res)).toBe('attachment_too_large');
    // Reading stopped soon after the limit: the limit plus a few chunks of read-ahead.
    expect(pulled).toBeLessThan(MAX_ATTACHMENT_BYTES + 8 * chunk.length);
  });

  it('refuses a big Content-Length before reading the body', async () => {
    const g = await createGroup(app);
    const res = await put(app, g, newId(), f.webp(), {
      headers: { 'content-length': String(over) },
    });
    expect(res.status).toBe(413);
  });

  it('accepts exactly the limit', async () => {
    const g = await createGroup(app);
    expect((await put(app, g, newId(), bigWebp(MAX_ATTACHMENT_BYTES))).status).toBe(201);
  });
});

describe('upload: idempotence and conflict', () => {
  it('answers 200 for the same ID with the same file, and stores one row', async () => {
    const g = await createGroup(app);
    const id = newId();
    const file = f.webp();
    expect((await put(app, g, id, file)).status).toBe(201);
    const again = await put(app, g, id, file);
    expect(again.status).toBe(200);
    expect(AttachmentUploadResponse.parse(await again.json()).sha256).toBe(f.sha256(file));
    expect(await rows(g.id)).toHaveLength(1);
    expect(storage.keys()).toHaveLength(1);
  });

  it('puts the object again when a repeat finds it missing', async () => {
    const g = await createGroup(app);
    const id = newId();
    const file = f.webp();
    await put(app, g, id, file);
    await storage.delete(objectKey(g.id, id));
    expect((await put(app, g, id, file)).status).toBe(200);
    expect(await storage.head(objectKey(g.id, id))).not.toBeNull();
  });

  it('answers 409 for the same ID with other content, and keeps the first file', async () => {
    const g = await createGroup(app);
    const id = newId();
    const first = f.webp(800, 600, 30);
    const second = f.webp(800, 600, 60);
    expect((await put(app, g, id, first)).status).toBe(201);
    const res = await put(app, g, id, second);
    expect(res.status).toBe(409);
    expect(await errorCode(res)).toBe('attachment_conflict');
    const dl = await get(app, g, id);
    expect(new Uint8Array(await dl.arrayBuffer())).toEqual(first);
    expect(await rows(g.id)).toHaveLength(1);
  });

  it('lets the same ID live in two groups', async () => {
    const a = await createGroup(app);
    const b = await createGroup(app);
    const id = newId();
    expect((await put(app, a, id, f.webp(800, 600, 30))).status).toBe(201);
    expect((await put(app, b, id, f.webp(800, 600, 60))).status).toBe(201);
    expect(storage.keys()).toHaveLength(2);
  });

  it('serialises two uploads of the same ID in one process', async () => {
    const g = await createGroup(app);
    const id = newId();
    const file = f.webp();
    const [one, two] = await Promise.all([put(app, g, id, file), put(app, g, id, file)]);
    expect([one.status, two.status].sort()).toEqual([200, 201]);
    expect(await rows(g.id)).toHaveLength(1);
  });
});

describe('quota', () => {
  it('refuses the file over the per-group count, and still answers a repeat with 200', async () => {
    const small = build(limitsWith({}, { maxAttachmentsPerGroup: 2 }));
    const g = await createGroup(small);
    const ids = [newId(), newId(), newId()];
    expect((await put(small, g, ids[0]!, f.webp(10, 10, 30))).status).toBe(201);
    expect((await put(small, g, ids[1]!, f.webp(10, 10, 40))).status).toBe(201);
    const full = await put(small, g, ids[2]!, f.webp(10, 10, 50));
    expect(full.status).toBe(413);
    expect(await errorCode(full)).toBe('quota_exceeded');
    expect((await put(small, g, ids[0]!, f.webp(10, 10, 30))).status).toBe(200);
    expect(await rows(g.id)).toHaveLength(2);
    // Another group is not affected.
    const other = await createGroup(small);
    expect((await put(small, other, newId(), f.webp())).status).toBe(201);
  });

  it('refuses the file over the per-group bytes', async () => {
    const small = build(limitsWith({}, { maxAttachmentBytesPerGroup: 5000 }));
    const g = await createGroup(small);
    expect((await put(small, g, newId(), bigWebp(3000))).status).toBe(201);
    const res = await put(small, g, newId(), bigWebp(2500));
    expect(res.status).toBe(413);
    expect(await errorCode(res)).toBe('quota_exceeded');
    expect(storage.keys()).toHaveLength(1);
  });

  it('gives room back when a ledger row is gone', async () => {
    const small = build(limitsWith({}, { maxAttachmentsPerGroup: 1 }));
    const g = await createGroup(small);
    const id = newId();
    await put(small, g, id, f.webp(10, 10, 30));
    expect((await put(small, g, newId(), f.webp(10, 10, 40))).status).toBe(413);
    await t.db.delete(attachmentObjects).where(eq(attachmentObjects.attachmentId, id));
    expect((await put(small, g, newId(), f.webp(10, 10, 40))).status).toBe(201);
  });

  it('refuses a new file when the instance is full, and keeps serving reads', async () => {
    const g0 = await createGroup(app);
    const keep = newId();
    await put(app, g0, keep, f.webp());
    const tight = build(limitsWith({}, { maxInstanceAttachmentBytes: 20_000 }));
    const res = await put(tight, g0, newId(), bigWebp(30_000));
    expect(res.status).toBe(413);
    expect(await errorCode(res)).toBe('instance_full');
    expect(await rows(g0.id)).toHaveLength(1);
    // A repeat of a stored file and a download still work.
    expect((await put(tight, g0, keep, f.webp())).status).toBe(200);
    expect((await get(tight, g0, keep)).status).toBe(200);
  });

  it('counts attachment bytes in the instance attachment cap', async () => {
    const tight = build(limitsWith({}, { maxInstanceAttachmentBytes: 40_000 }));
    const g = await createGroup(tight);
    expect((await put(tight, g, newId(), bigWebp(15_000))).status).toBe(201);
    expect(
      (
        await put(
          tight,
          g,
          newId(),
          bigWebp(15_000).map((b, i) => (i === 100 ? b ^ 1 : b)),
        )
      ).status,
    ).toBe(201);
    const res = await put(
      tight,
      g,
      newId(),
      bigWebp(15_000).map((b, i) => (i === 101 ? b ^ 1 : b)),
    );
    expect(res.status).toBe(413);
    expect(await errorCode(res)).toBe('instance_full');
  });
});

describe('separate instance caps for files and events (M3 security review, S2)', () => {
  it('lets pushes of events continue when the file store is full, and refuses only uploads', async () => {
    const tight = build(limitsWith({}, { maxInstanceAttachmentBytes: 20_000 }));
    const g = await createGroup(tight);
    expect((await put(tight, g, newId(), bigWebp(15_000))).status).toBe(201);
    const refused = await put(
      tight,
      g,
      newId(),
      bigWebp(15_000).map((b, i) => (i === 101 ? b ^ 1 : b)),
    );
    expect(refused.status).toBe(413);
    expect(await errorCode(refused)).toBe('instance_full');
    // The file store is full, the event store is not: a push still works.
    expect((await push(tight, g, [oneMember(g, 'Bo')])).status).toBe(200);
  });

  it('lets uploads continue when the event cap is full, and refuses only pushes', async () => {
    const tight = build(limitsWith({}, { maxInstanceStorageBytes: 1 }));
    const g = await createGroupBeforeCap();
    expect((await put(tight, g, newId(), bigWebp(15_000))).status).toBe(201);
    const full = await push(tight, g, [oneMember(g, 'Bo')]);
    expect(full.status).toBe(413);
    expect(await errorCode(full)).toBe('instance_full');
  });

  async function createGroupBeforeCap(): Promise<Group> {
    // Groups are created through an app with the default caps, then used through the tight one.
    return createGroup(app);
  }
});

describe('auth', () => {
  it('answers every auth failure with the same 401, for PUT and GET', async () => {
    const a = await createGroup(app);
    const b = await createGroup(app);
    const id = newId();
    const file = f.webp();
    await put(app, a, id, file);
    const cases: Array<() => Response | Promise<Response>> = [
      () =>
        app.request(`/v1/groups/${a.id}/attachments/${id}`, {
          method: 'PUT',
          body: file,
          headers: { 'content-type': 'image/webp', [ATTACHMENT_SHA256_HEADER]: f.sha256(file) },
        }),
      () => put(app, a, newId(), file, { token: 'not-a-token' }),
      () => put(app, a, newId(), file, { token: newGroupToken() }),
      () => put(app, a, newId(), file, { token: b.token }),
      () => put(app, b, newId(), file, { groupInPath: a.id }),
      () => get(app, a, id, { token: newGroupToken() }),
      () => get(app, a, id, { token: b.token }),
      () => get(app, b, id, { groupInPath: a.id }),
      () => app.request(`/v1/groups/${a.id}/attachments/${id}`),
    ];
    for (const run of cases) {
      const res = await run();
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual(UNAUTHORIZED);
      expect(res.headers.get('www-authenticate')).toBe('Bearer');
    }
    expect(storage.keys()).toEqual([`${a.id}/${id}`]);
  });

  it('refuses a token in the query string or the path', async () => {
    const g = await createGroup(app);
    const id = newId();
    await put(app, g, id, f.webp());
    const res = await app.request(`/v1/groups/${g.id}/attachments/${id}?token=${g.token}`);
    expect(res.status).toBe(401);
  });

  it('needs the PIN grant when the group has a PIN', async () => {
    const g = await createGroup(app);
    const id = newId();
    const file = f.webp();
    await put(app, g, id, file);
    const grant = newGroupToken();
    const set = await app.request(`/v1/groups/${g.id}/pin`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${g.token}` },
      body: JSON.stringify({
        current_pin: null,
        new_pin: '482916',
        grant,
        device_id: 'device-a-0001',
      }),
    });
    expect(set.status).toBe(200);

    const noGrant = await put(app, g, newId(), file);
    expect(noGrant.status).toBe(403);
    expect(await errorCode(noGrant)).toBe('pin_required');
    expect((await get(app, g, id)).status).toBe(403);
    expect((await get(app, g, id, { grant: newGroupToken() })).status).toBe(403);

    const other = f.webp(800, 600, 99);
    expect((await put(app, g, newId(), other, { grant })).status).toBe(201);
    const dl = await get(app, g, id, { grant });
    expect(dl.status).toBe(200);
    expect(new Uint8Array(await dl.arrayBuffer())).toEqual(file);
  });

  it('stores nothing when the link was rotated while the body was on its way (R2)', async () => {
    const g = await createGroup(app);
    const id = newId();
    const file = f.webp();
    let sent = false;
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (!sent) {
          sent = true;
          controller.enqueue(file);
          return;
        }
        // The body is complete. A rotation commits before the request is stored.
        await t.db
          .update(groups)
          .set({ tokenHash: hashGroupToken(newGroupToken()) })
          .where(eq(groups.id, g.id));
        controller.close();
      },
    });
    const res = await put(app, g, id, file, { body });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual(UNAUTHORIZED);
    expect(storage.keys()).toEqual([]);
    expect(await rows()).toEqual([]);
  });
});

describe('download', () => {
  it('streams the file with the safe headers', async () => {
    const g = await createGroup(app);
    const id = newId();
    const file = f.jpeg(300, 200);
    await put(app, g, id, file, { type: 'image/jpeg' });
    const res = await get(app, g, id);
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(file);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-disposition')).toBe('inline; filename="attachment.jpg"');
    // No HTTP cache (S6): "Leave group" cannot clear it.
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('content-length')).toBe(String(file.length));
  });

  it('uses the stored type and a fixed name for WebP', async () => {
    const g = await createGroup(app);
    const id = newId();
    await put(app, g, id, f.webp());
    const res = await get(app, g, id);
    expect(res.headers.get('content-type')).toBe('image/webp');
    expect(res.headers.get('content-disposition')).toBe('inline; filename="attachment.webp"');
  });

  it('answers 404 for an unknown or malformed ID, and for a file the store lost', async () => {
    const g = await createGroup(app);
    expect((await get(app, g, newId())).status).toBe(404);
    expect((await get(app, g, 'abc')).status).toBe(404);
    const id = newId();
    await put(app, g, id, f.webp());
    await storage.delete(objectKey(g.id, id));
    expect((await get(app, g, id)).status).toBe(404);
  });

  it('never gives a file of another group', async () => {
    const a = await createGroup(app);
    const b = await createGroup(app);
    const id = newId();
    await put(app, a, id, f.webp());
    // B asks for A's path: the uniform 401. B asks with its own path and A's ID: 404.
    expect((await get(app, b, id, { groupInPath: a.id })).status).toBe(401);
    expect((await get(app, b, id)).status).toBe(404);
    expect((await put(app, b, id, f.webp(), { groupInPath: a.id })).status).toBe(401);
    expect(await rows(a.id)).toHaveLength(1);
    expect(await rows(b.id)).toHaveLength(0);
  });
});

describe('rate limits and storage failure', () => {
  it('uploads have their own bucket: a burst of uploads never blocks push or pull', async () => {
    const tight = build(limitsWith({ uploadPerGroup: { max: 2, windowSeconds: 3600 } }));
    const g = await createGroup(tight);
    expect((await put(tight, g, newId(), f.webp(10, 10, 30))).status).toBe(201);
    expect((await put(tight, g, newId(), f.webp(10, 10, 40))).status).toBe(201);
    const limited = await put(tight, g, newId(), f.webp(10, 10, 50));
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    expect((await push(tight, g, [oneMember(g, 'Ben')])).status).toBe(200);
    const pulled = await tight.request(`/v1/groups/${g.id}/events`, {
      headers: { authorization: `Bearer ${g.token}` },
    });
    expect(pulled.status).toBe(200);
  });

  it('downloads do not use the sync pull bucket of the group', async () => {
    const tight = build(limitsWith({ pullPerGroup: { max: 3, windowSeconds: 3600 } }));
    const g = await createGroup(tight);
    const id = newId();
    await put(tight, g, id, f.webp());
    for (let i = 0; i < 3; i += 1) expect((await get(tight, g, id)).status).toBe(200);
    expect((await get(tight, g, id)).status).toBe(429);
    const pulled = await tight.request(`/v1/groups/${g.id}/events`, {
      headers: { authorization: `Bearer ${g.token}` },
    });
    expect(pulled.status).toBe(200);
  });

  it('answers 503 and gives the quota back when the store fails, then works on retry', async () => {
    let fail = true;
    const flaky: ObjectStorage = {
      ...storage,
      put: async (key, body, type) => {
        if (fail) throw new StorageError('down');
        return storage.put(key, body, type);
      },
    };
    const small = build(limitsWith({}, { maxAttachmentsPerGroup: 1 }), flaky);
    const g = await createGroup(small);
    const id = newId();
    const file = f.webp();
    const res = await put(small, g, id, file);
    expect(res.status).toBe(503);
    expect(await errorCode(res)).toBe('storage_unavailable');
    expect(await rows(g.id)).toEqual([]);
    fail = false;
    expect((await put(small, g, id, file)).status).toBe(201);
  });

  it('keeps the API free of storage details in errors', async () => {
    const dead: ObjectStorage = {
      ...storage,
      put: async () => {
        throw new StorageError('http://minio:9000/bucket secret-key');
      },
    };
    const a = build(PERMISSIVE_TEST_LIMITS, dead);
    const g = await createGroup(a);
    const res = await put(a, g, newId(), f.webp());
    expect(JSON.stringify(await res.json())).not.toMatch(/minio|secret|bucket/);
  });
});

describe('without storage', () => {
  it('has no attachment route', async () => {
    const bare = makeApp(t, PERMISSIVE_TEST_LIMITS);
    const g = await createGroup(bare);
    expect((await put(bare, g, newId(), f.webp())).status).toBe(404);
  });
});

describe('other routes keep their body limit', () => {
  it('still refuses a push body over the JSON limit', async () => {
    const g = await createGroup(app);
    const res = await app.request(`/v1/groups/${g.id}/events`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${g.token}`,
        'content-length': String(2_000_000),
      },
      body: JSON.stringify({ events: [], pad: 'x'.repeat(1_100_000) }),
    });
    expect(res.status).toBe(413);
  });
});

describe('upload memory: body slots and deadline (S1)', () => {
  /** A body that sends `first` and then stalls until `finish` is called. Counts reads. */
  function stalled(first: Uint8Array, rest: Uint8Array) {
    let reads = 0;
    let finish!: () => void;
    const go = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let started!: () => void;
    const reading = new Promise<void>((resolve) => {
      started = resolve;
    });
    const body = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          reads += 1;
          if (reads === 1) {
            controller.enqueue(first);
            started();
            return;
          }
          await go;
          if (rest.length > 0) controller.enqueue(rest);
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    return { body, finish, reading, reads: () => reads };
  }

  function putFrom(a: Hono, g: Group, id: string, file: Uint8Array, ip: string, body: unknown) {
    return Promise.resolve(
      a.request(
        `/v1/groups/${g.id}/attachments/${id}`,
        {
          method: 'PUT',
          headers: {
            authorization: `Bearer ${g.token}`,
            'content-type': 'image/webp',
            [ATTACHMENT_SHA256_HEADER]: f.sha256(file),
          },
          body,
          duplex: 'half',
        } as RequestInit,
        socket(ip),
      ),
    );
  }

  function withUpload(upload: Partial<LimitsConfig['upload']>): Hono {
    const l = limitsWith();
    return build({ ...l, upload: { ...l.upload, ...upload } });
  }

  it('answers 429 with Retry-After and reads no body byte when the process slots are full', async () => {
    const a = withUpload({ maxInFlight: 2, maxInFlightPerIp: 10, busyRetrySeconds: 7 });
    const g = await createGroup(a);
    const file = f.webp();
    const slow = [
      stalled(file.slice(0, 10), file.slice(10)),
      stalled(file.slice(0, 10), file.slice(10)),
    ];
    const ids = [newId(), newId()];
    const pending = slow.map((s, i) => putFrom(a, g, ids[i]!, file, `198.51.100.${i + 1}`, s.body));
    await Promise.all(slow.map((s) => s.reading));

    const third = stalled(file, new Uint8Array(0));
    const refused = await putFrom(a, g, newId(), file, '198.51.100.9', third.body);
    expect(refused.status).toBe(429);
    expect(refused.headers.get('retry-after')).toBe('7');
    expect(await errorCode(refused)).toBe('rate_limited');
    expect(third.reads()).toBe(0);

    // The slots come back when the stalled uploads end.
    for (const s of slow) s.finish();
    expect((await Promise.all(pending)).map((r) => r.status)).toEqual([201, 201]);
    expect((await put(a, g, newId(), f.webp(10, 10, 40))).status).toBe(201);
  });

  it('answers 429 for a second body of one IP, while another IP still uploads', async () => {
    const a = withUpload({ maxInFlight: 10, maxInFlightPerIp: 1 });
    const g = await createGroup(a);
    const file = f.webp();
    const slow = stalled(file.slice(0, 10), file.slice(10));
    const pending = putFrom(a, g, newId(), file, '2001:db8:1:1::5', slow.body);
    await slow.reading;

    // Same /64 prefix, another address: the same IP key.
    const same = stalled(file, new Uint8Array(0));
    const refused = await putFrom(a, g, newId(), file, '2001:db8:1:1::6', same.body);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    expect(same.reads()).toBe(0);

    const other = await putFrom(a, g, newId(), file, '198.51.100.20', file);
    expect(other.status).toBe(201);

    slow.finish();
    expect((await pending).status).toBe(201);
  });

  it('answers 408 for a body slower than the deadline, stores nothing, and frees the slot', async () => {
    const a = withUpload({ maxInFlight: 1, bodyDeadlineSeconds: 1 });
    const g = await createGroup(a);
    const file = f.webp();
    const slow = stalled(file.slice(0, 10), file.slice(10));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    const answer = putFrom(a, g, newId(), file, '198.51.100.30', slow.body);
    await vi.advanceTimersByTimeAsync(1_000);
    const res = await answer;

    vi.useRealTimers();
    expect(res.status).toBe(408);
    expect(await errorCode(res)).toBe('attachment_timeout');
    expect(await rows(g.id)).toEqual([]);
    expect(storage.keys()).toEqual([]);
    expect((await put(a, g, newId(), file)).status).toBe(201);
  }, 10_000);

  it('answers 408 within the first-byte deadline to a body that sends nothing (Fable review, A7)', async () => {
    const a = withUpload({ maxInFlight: 1, firstByteSeconds: 1, bodyDeadlineSeconds: 20 });
    const g = await createGroup(a);
    const file = f.webp();
    const silent = new ReadableStream<Uint8Array>(
      { pull: () => new Promise<void>(() => undefined) },
      { highWaterMark: 0 },
    );
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    const answered: { status?: number } = {};
    void putFrom(a, g, newId(), file, '198.51.100.31', silent).then((res) => {
      answered.status = res.status;
    });
    await vi.advanceTimersByTimeAsync(1_000);

    vi.useRealTimers();
    expect(answered.status).toBe(408);
    // The slot is free again at once.
    expect((await put(a, g, newId(), file)).status).toBe(201);
  }, 10_000);

  it('stores exactly the bytes that arrived when Content-Length is right or wrong', async () => {
    const g = await createGroup(app);
    const file = f.webp(800, 600, 200);
    const exact = newId();
    expect(
      (await put(app, g, exact, file, { headers: { 'content-length': String(file.length) } }))
        .status,
    ).toBe(201);
    const stored = await get(app, g, exact);
    expect(new Uint8Array(await stored.arrayBuffer())).toEqual(file);
    // A body longer than announced is still read in full and checked.
    const longer = newId();
    const res = await put(app, g, longer, file, { headers: { 'content-length': '20' } });
    expect(res.status).toBe(201);
    expect(new Uint8Array(await (await get(app, g, longer)).arrayBuffer())).toEqual(file);
  });
});

describe('repeat upload keeps no orphan object (S10)', () => {
  it('deletes the healed object when the row went away during the put', async () => {
    const g = await createGroup(app);
    const id = newId();
    const file = f.webp();
    expect((await put(app, g, id, file)).status).toBe(201);
    await storage.delete(objectKey(g.id, id));
    // The orphan clean up (or a purge) deletes the row while the repeat puts the object again.
    const racing: ObjectStorage = {
      ...storage,
      put: async (key, body, type) => {
        await t.db
          .delete(attachmentObjects)
          .where(and(eq(attachmentObjects.groupId, g.id), eq(attachmentObjects.attachmentId, id)));
        return storage.put(key, body, type);
      },
    };
    const a = build(PERMISSIVE_TEST_LIMITS, racing);
    const res = await put(a, g, id, file);
    expect(res.status).toBe(401);
    expect(storage.keys()).toEqual([]);
  });
});

// Keep the imports that only some cases use.
void and;

/** A small made-up PDF. `body` goes between the header and the end marker. */
function pdf(body = '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj', size = 0): Uint8Array {
  const text = `%PDF-1.4\n${body}\n${' '.repeat(size)}\ntrailer << /Root 1 0 R >>\n%%EOF\n`;
  return new TextEncoder().encode(text);
}

describe('PDF attachments (bill PDFs of recurring runs)', () => {
  it('stores a PDF with no picture size and serves it as a sandboxed download', async () => {
    const g = await createGroup(app);
    const id = newId();
    const file = pdf();
    const res = await put(app, g, id, file, { type: 'application/pdf' });
    expect(res.status).toBe(201);
    expect(AttachmentUploadResponse.parse(await res.json())).toEqual({
      attachment_id: id,
      mime: 'application/pdf',
      bytes: file.length,
      width: null,
      height: null,
      sha256: f.sha256(file),
    });
    const [row] = await rows(g.id);
    expect(row).toMatchObject({ mime: 'application/pdf', width: null, height: null });

    const back = await get(app, g, id);
    expect(new Uint8Array(await back.arrayBuffer())).toEqual(file);
    expect(back.headers.get('content-type')).toBe('application/pdf');
    expect(back.headers.get('content-disposition')).toBe('attachment; filename="attachment.pdf"');
    expect(back.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect(back.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('takes a PDF over the photo limit, up to MAX_PDF_ATTACHMENT_BYTES, and no further', async () => {
    const g = await createGroup(app);
    const fits = pdf(undefined, MAX_ATTACHMENT_BYTES + 1000);
    expect((await put(app, g, newId(), fits, { type: 'application/pdf' })).status).toBe(201);
    const over = pdf(undefined, MAX_PDF_ATTACHMENT_BYTES);
    const res = await put(app, g, newId(), over, { type: 'application/pdf' });
    expect(res.status).toBe(413);
    expect(await errorCode(res)).toBe('attachment_too_large');
    // A photo keeps its own, smaller limit.
    const photo = await put(app, g, newId(), oversized(MAX_ATTACHMENT_BYTES + 2));
    expect(photo.status).toBe(413);
  });

  it('refuses a PDF with active content, a cut-off PDF, and a photo sent as a PDF', async () => {
    const g = await createGroup(app);
    for (const body of [
      '1 0 obj << /OpenAction 2 0 R >> endobj',
      '2 0 obj << /S /JavaScript /JS (app.alert(1)) >> endobj',
      '3 0 obj << /S /J#61vaScript >> endobj',
      '4 0 obj << /Type /EmbeddedFile >> endobj',
      '5 0 obj << /S /Launch /F (calc.exe) >> endobj',
    ]) {
      const res = await put(app, g, newId(), pdf(body), { type: 'application/pdf' });
      expect(res.status, body).toBe(422);
      expect(await errorCode(res), body).toBe('attachment_active_content');
    }
    const cut = pdf().slice(0, 40);
    const res = await put(app, g, newId(), cut, { type: 'application/pdf' });
    expect(await errorCode(res)).toBe('attachment_invalid');
    const photo = await put(app, g, newId(), f.webp(), { type: 'application/pdf' });
    expect(await errorCode(photo)).toBe('attachment_invalid');
    const asPhoto = await put(app, g, newId(), pdf(), { type: 'image/jpeg' });
    expect(await errorCode(asPhoto)).toBe('attachment_invalid');
    expect(await rows()).toEqual([]);
  });
});
