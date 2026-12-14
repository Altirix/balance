import { request as httpRequest, createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { fileFor, MIME } from '@balance/tools-ci/static-server';

export interface StaticServerOptions {
  /** Directory with the built web app. */
  root: string;
  /** Headers added to every response, proxied API responses included (like Caddy `header`). */
  headers: Record<string, string>;
  /** Response headers removed from every response. */
  removeHeaders: string[];
  /** Port of the API. Paths under /v1 go there, so the browser sees one origin. */
  apiPort: number;
}

/**
 * Static server like production: files from the build, history fallback to index.html for
 * paths without a file extension, `/v1` proxied to the API, the real security headers on
 * every response.
 */
export async function startStaticServer(
  options: StaticServerOptions,
): Promise<{ server: Server; port: number }> {
  const root = resolve(options.root);
  const decorate = (res: import('node:http').ServerResponse) => {
    for (const [name, value] of Object.entries(options.headers)) res.setHeader(name, value);
  };

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/v1' || url.pathname.startsWith('/v1/')) {
      const upstream = httpRequest(
        {
          host: '127.0.0.1',
          port: options.apiPort,
          method: req.method,
          path: url.pathname + url.search,
          headers: req.headers,
        },
        (answer) => {
          decorate(res);
          for (const [name, value] of Object.entries(answer.headers)) {
            if (value !== undefined) res.setHeader(name, value);
          }
          for (const name of options.removeHeaders) res.removeHeader(name);
          res.writeHead(answer.statusCode ?? 502);
          answer.pipe(res);
        },
      );
      upstream.on('error', () => {
        if (res.headersSent) {
          res.destroy();
          return;
        }
        res.writeHead(502, { 'content-type': 'text/plain' });
        res.end('bad gateway');
      });
      // A browser that closes an event stream must close the upstream request too.
      res.on('close', () => {
        if (!res.writableFinished) upstream.destroy();
      });
      req.pipe(upstream);
      return;
    }

    void (async () => {
      let file = await fileFor(root, url.pathname);
      // History fallback: client routes such as /g and /group have no file.
      if (file === null && extname(url.pathname) === '') file = join(root, 'index.html');
      decorate(res);
      for (const name of options.removeHeaders) res.removeHeader(name);
      if (file === null) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('not found');
        return;
      }
      const body = await readFile(file);
      const noCache = file.endsWith('index.html') || file.endsWith('sw.js');
      res.writeHead(200, {
        'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
        ...(noCache ? { 'cache-control': 'no-cache' } : {}),
        // Like Caddy: the on-device reader files sit in a versioned folder and never change.
        ...(url.pathname.startsWith('/ocr/')
          ? { 'cache-control': 'public, max-age=31536000, immutable' }
          : {}),
      });
      res.end(body);
    })();
  });

  await new Promise<void>((ok, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', ok);
  });
  return { server, port: (server.address() as AddressInfo).port };
}
