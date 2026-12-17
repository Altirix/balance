import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createS3Storage, type S3Storage } from '../../src/storage/s3';
import { sha256Hex, signRequest } from '../../src/storage/sigv4';
import { StorageError } from '../../src/storage/types';

const ACCESS = 'balance';
const SECRET = 'test-secret-key-1234';
const REGION = 'us-east-1';
const BUCKET = 'balance-attachments';
const G = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b';
const A1 = '0190a1b2-c3d4-7e5f-8a6b-111111111111';
const A2 = '0190a1b2-c3d4-7e5f-8a6b-222222222222';
const A3 = '0190a1b2-c3d4-7e5f-8a6b-333333333333';

/** A small fake of an S3 server. It checks every signature with the same secret. */
class FakeS3 {
  objects = new Map<string, { body: Buffer; type: string }>();
  bucketMade = false;
  badSignatures = 0;
  requests: string[] = [];
  forceStatus: number | null = null;
  pageSize = 2;
  server: Server;
  url = '';

  constructor() {
    this.server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => this.handle(req, res, Buffer.concat(chunks)));
    });
  }

  async start(): Promise<void> {
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((r) => this.server.close(r));
  }

  private verify(req: import('node:http').IncomingMessage, body: Buffer): boolean {
    const auth = req.headers.authorization ?? '';
    const signed = /SignedHeaders=([^,]+),/.exec(auth)?.[1]?.split(';') ?? [];
    const extra: Record<string, string> = {};
    for (const name of signed) {
      if (['host', 'x-amz-date', 'x-amz-content-sha256'].includes(name)) continue;
      extra[name] = String(req.headers[name] ?? '');
    }
    const stamp = String(req.headers['x-amz-date']);
    const date = new Date(
      `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}Z`,
    );
    if (req.headers['x-amz-content-sha256'] !== sha256Hex(body)) return false;
    const expected = signRequest({
      method: req.method ?? 'GET',
      url: new URL(`${this.url}${req.url}`),
      headers: extra,
      payloadHash: sha256Hex(body),
      accessKey: ACCESS,
      secretKey: SECRET,
      region: REGION,
      date,
    }).authorization;
    return expected === auth;
  }

  private handle(
    req: import('node:http').IncomingMessage,
    res: import('node:http').ServerResponse,
    body: Buffer,
  ): void {
    const url = new URL(`${this.url}${req.url}`);
    this.requests.push(`${req.method} ${url.pathname}${url.search}`);
    if (!this.verify(req, body)) {
      this.badSignatures += 1;
      res.writeHead(403).end('<Error>SignatureDoesNotMatch</Error>');
      return;
    }
    if (this.forceStatus !== null) {
      res.writeHead(this.forceStatus).end('<Error>secret-detail-in-body</Error>');
      return;
    }
    const path = decodeURIComponent(url.pathname);
    if (path === `/${BUCKET}`) {
      if (req.method === 'PUT') {
        if (this.bucketMade) res.writeHead(409).end('<Error>BucketAlreadyOwnedByYou</Error>');
        else {
          this.bucketMade = true;
          res.writeHead(200).end();
        }
        return;
      }
      if (req.method === 'GET') return this.list(url, res);
    }
    const key = path.slice(`/${BUCKET}/`.length);
    if (req.method === 'PUT') {
      this.objects.set(key, { body, type: String(req.headers['content-type']) });
      res.writeHead(200).end();
    } else if (req.method === 'GET' || req.method === 'HEAD') {
      const o = this.objects.get(key);
      if (o === undefined) return void res.writeHead(404).end('<Error>NoSuchKey</Error>');
      res.writeHead(200, { 'content-type': o.type, 'content-length': o.body.length });
      res.end(req.method === 'HEAD' ? undefined : o.body);
    } else if (req.method === 'DELETE') {
      this.objects.delete(key);
      res.writeHead(204).end();
    } else res.writeHead(405).end();
  }

  private list(url: URL, res: import('node:http').ServerResponse): void {
    const prefix = url.searchParams.get('prefix') ?? '';
    const token = url.searchParams.get('continuation-token');
    const all = [...this.objects.keys()].filter((k) => k.startsWith(prefix)).sort();
    const start = token === null ? 0 : Number(token);
    const page = all.slice(start, start + this.pageSize);
    const more = start + this.pageSize < all.length;
    res.writeHead(200, { 'content-type': 'application/xml' });
    res.end(
      `<?xml version="1.0"?><ListBucketResult><IsTruncated>${more}</IsTruncated>` +
        (more ? `<NextContinuationToken>${start + this.pageSize}</NextContinuationToken>` : '') +
        page.map((k) => `<Contents><Key>${k}</Key></Contents>`).join('') +
        '</ListBucketResult>',
    );
  }
}

let fake: FakeS3;
let s3: S3Storage;

beforeEach(async () => {
  fake = new FakeS3();
  await fake.start();
  s3 = createS3Storage({
    endpoint: fake.url,
    bucket: BUCKET,
    region: REGION,
    accessKey: ACCESS,
    secretKey: SECRET,
  });
});

afterEach(async () => {
  await fake.stop();
});

async function readAll(body: ReadableStream<Uint8Array>): Promise<string> {
  return new Response(body).text();
}

describe('S3 adapter against a fake server', () => {
  it('puts, heads, gets and deletes with valid signatures', async () => {
    const key = `${G}/${A1}`;
    await s3.put(key, new TextEncoder().encode('hello image'), 'image/webp');
    expect(fake.objects.get(`${G}/${A1}`)?.type).toBe('image/webp');
    expect(await s3.head(key)).toEqual({ bytes: 11, contentType: 'image/webp' });
    const got = await s3.get(key);
    expect(got?.contentType).toBe('image/webp');
    expect(await readAll(got!.body)).toBe('hello image');
    await s3.delete(key);
    expect(await s3.head(key)).toBeNull();
    expect(await s3.get(key)).toBeNull();
    await s3.delete(key); // deleting a missing object is fine
    expect(fake.badSignatures).toBe(0);
  });

  it('makes the bucket once and accepts 409 when it exists', async () => {
    await s3.ensureBucket();
    await s3.ensureBucket();
    expect(fake.bucketMade).toBe(true);
    expect(fake.badSignatures).toBe(0);
  });

  it('deletes by prefix over several list pages, and only under the prefix', async () => {
    for (const a of [A1, A2, A3]) await s3.put(`${G}/${a}`, new Uint8Array([1]), 'image/webp');
    const other = '0190a1b2-c3d4-7e5f-8a6b-999999999999';
    await s3.put(`${other}/${A1}`, new Uint8Array([1]), 'image/webp');
    expect(await s3.deleteByPrefix(`${G}/`)).toBe(3);
    expect([...fake.objects.keys()]).toEqual([`${other}/${A1}`]);
    expect(fake.badSignatures).toBe(0);
  });

  it('refuses a bad key or prefix before any request', async () => {
    const before = fake.requests.length;
    await expect(s3.put('../etc/passwd', new Uint8Array(1), 'image/webp')).rejects.toBeInstanceOf(
      StorageError,
    );
    await expect(s3.get('a//b')).rejects.toBeInstanceOf(StorageError);
    await expect(s3.deleteByPrefix('')).rejects.toBeInstanceOf(StorageError);
    await expect(s3.deleteByPrefix('/')).rejects.toBeInstanceOf(StorageError);
    await expect(s3.deleteByPrefix(G)).rejects.toBeInstanceOf(StorageError); // no trailing slash
    expect(fake.requests.length).toBe(before);
  });

  it('fails with a fixed message that holds no body, URL or secret', async () => {
    fake.forceStatus = 500;
    const err = await s3
      .put(`${G}/${A1}`, new Uint8Array(1), 'image/webp')
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(StorageError);
    expect((err as StorageError).status).toBe(500);
    const text = JSON.stringify([(err as Error).message, (err as Error).stack]);
    for (const leak of ['secret-detail', SECRET, fake.url, G, 'Authorization']) {
      expect(text).not.toContain(leak);
    }
  });

  it('rejects a wrong secret as a store failure', async () => {
    const bad = createS3Storage({
      endpoint: fake.url,
      bucket: BUCKET,
      region: REGION,
      accessKey: ACCESS,
      secretKey: 'another-secret-key',
    });
    const err = await bad
      .put(`${G}/${A1}`, new Uint8Array(1), 'image/webp')
      .catch((e: unknown) => e);
    expect((err as StorageError).status).toBe(403);
    expect(fake.badSignatures).toBe(1);
  });

  it('reports an unreachable store as a StorageError', async () => {
    const dead = createS3Storage({
      endpoint: 'http://127.0.0.1:1',
      bucket: BUCKET,
      region: REGION,
      accessKey: ACCESS,
      secretKey: SECRET,
      timeoutMs: 2000,
    });
    await expect(dead.head(`${G}/${A1}`)).rejects.toMatchObject({
      name: 'StorageError',
      status: null,
    });
  });
});

describe('S3 adapter timeout (S11)', () => {
  /** A fetch that answers at once and sends the body slowly. It ends the body on abort, as fetch does. */
  function slowBodyFetch(delayMs: number): typeof fetch {
    return (async (_url: unknown, init?: RequestInit) => {
      const signal = init?.signal ?? undefined;
      let sent = 0;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          signal?.addEventListener('abort', () => controller.error(new Error('aborted')));
        },
        async pull(controller) {
          sent += 1;
          if (sent > 1) await new Promise((r) => setTimeout(r, delayMs));
          if (signal?.aborted) return;
          if (sent <= 3) controller.enqueue(new TextEncoder().encode(`part${sent};`));
          else controller.close();
        },
      });
      return new Response(body, {
        status: 200,
        headers: { 'content-type': 'image/webp', 'content-length': '18' },
      });
    }) as typeof fetch;
  }

  function adapter(doFetch: typeof fetch, timeoutMs: number): S3Storage {
    return createS3Storage({
      endpoint: 'http://store.test',
      bucket: BUCKET,
      region: REGION,
      accessKey: ACCESS,
      secretKey: SECRET,
      fetch: doFetch,
      timeoutMs,
    });
  }

  it('lets a download body run longer than the timeout once the headers are in', async () => {
    const s = adapter(slowBodyFetch(80), 50);
    const got = await s.get(`${G}/${A1}`);
    expect(await readAll(got!.body)).toBe('part1;part2;part3;');
  });

  it('still ends a request whose headers do not arrive in time', async () => {
    const hang = ((_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      })) as typeof fetch;
    const s = adapter(hang, 50);
    await expect(s.get(`${G}/${A1}`)).rejects.toBeInstanceOf(StorageError);
    await expect(s.head(`${G}/${A1}`)).rejects.toBeInstanceOf(StorageError);
  });

  it('drops the closing slashes of the endpoint, however many', async () => {
    const urls: string[] = [];
    const record = ((url: string | URL) => {
      urls.push(String(url));
      return Promise.resolve(new Response(null, { status: 404 }));
    }) as typeof fetch;
    const s = createS3Storage({
      endpoint: `http://store.test${'/'.repeat(50_000)}`,
      bucket: BUCKET,
      region: REGION,
      accessKey: ACCESS,
      secretKey: SECRET,
      fetch: record,
    });
    await s.head(`${G}/${A1}`);
    expect(urls[0]?.startsWith(`http://store.test/${BUCKET}/`)).toBe(true);
  });
});
