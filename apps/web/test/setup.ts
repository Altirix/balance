import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// The live update stream (M3-06) stays silent in tests unless a test passes its own stream: the
// default opener waits until the engine aborts it, and never calls `fetch`.
vi.mock('../src/api/stream', () => ({
  openGroupStream: (_groupId: string, _auth: unknown, signal: AbortSignal) =>
    new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), {
        once: true,
      });
    }),
}));

afterEach(() => {
  cleanup();
});
