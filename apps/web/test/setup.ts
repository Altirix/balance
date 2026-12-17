import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { en } from '../src/i18n/en';
import { lazyCopy } from '../src/i18n/en.lazy';

// Every screen's copy, as if each lazy screen had loaded (the app adds it with the first one).
Object.assign(en, lazyCopy);

// The live update stream stays silent in tests unless a test passes its own stream: the
// default opener waits until the engine aborts it, and never calls `fetch`.
vi.mock('../src/api/stream', () => ({
  openGroupStream: (_groupId: string, _auth: unknown, signal: AbortSignal) =>
    new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), {
        once: true,
      });
    }),
}));

// `findBy*` and `waitFor` wait 1 second by default. A busy machine (other test runs, CI with few
// cores) can need more for a screen that reads IndexedDB first, so every web test waits longer.
// A test that passes still ends as soon as its check holds.
configure({ asyncUtilTimeout: 5000 });

// jsdom 31.3 answers media queries against its 1024px window, which would put every screen in its
// desktop layout. Tests are written for the phone layout, so by default no query matches; a test
// that wants the desktop board stubs `matchMedia` itself (desk-panel.test.tsx). Test files that
// run in Node have no window.
if (typeof window !== 'undefined') {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

// jsdom's Blob has no `stream()`, which Node's `Response` calls on a body it is given. Browsers
// have it; the app keeps downloaded reader files as `new Response(blob)`.
if (typeof Blob !== 'undefined' && !('stream' in Blob.prototype)) {
  Object.defineProperty(Blob.prototype, 'stream', {
    configurable: true,
    value(this: Blob) {
      return new ReadableStream<Uint8Array>({
        start: async (controller) => {
          controller.enqueue(new Uint8Array(await this.arrayBuffer()));
          controller.close();
        },
      });
    },
  });
}

afterEach(() => {
  cleanup();
});
