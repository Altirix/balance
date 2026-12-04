import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/** Anything with a Fetch API handler, such as a Hono app. */
export interface FetchApp {
  fetch: (request: Request) => Response | Promise<Response>;
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/** Serves a Fetch API app over node:http on 127.0.0.1 with a random free port. Bodies stream. */
export async function listenFetchApp(app: FetchApp): Promise<{ server: Server; port: number }> {
  const server = createServer((req, res) => {
    void (async () => {
      try {
        const headers = new Headers();
        for (const [name, value] of Object.entries(req.headers)) {
          if (value === undefined) continue;
          headers.set(name, Array.isArray(value) ? value.join(', ') : value);
        }
        const method = req.method ?? 'GET';
        const hasBody = method !== 'GET' && method !== 'HEAD';
        // A client that goes away aborts the request, like @hono/node-server does. The event
        // stream (M3-06) relies on it to free its place.
        const gone = new AbortController();
        res.on('close', () => {
          if (!res.writableFinished) gone.abort();
        });
        const request = new Request(`http://${req.headers.host ?? '127.0.0.1'}${req.url ?? '/'}`, {
          method,
          headers,
          signal: gone.signal,
          ...(hasBody ? { body: new Uint8Array(await readBody(req)) } : {}),
        });
        const response = await app.fetch(request);
        res.writeHead(response.status, Object.fromEntries(response.headers));
        if (response.body === null) {
          res.end();
          return;
        }
        // Write each chunk as it comes, so a stream is not held back until it ends.
        const reader = response.body.getReader();
        gone.signal.addEventListener('abort', () => void reader.cancel().catch(() => {}));
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(value);
        }
        res.end();
      } catch {
        if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain' });
        res.end('harness error');
      }
    })();
  });
  await new Promise<void>((ok, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', ok);
  });
  return { server, port: (server.address() as AddressInfo).port };
}
