import type { PaddleFromWorker, PaddleToWorker } from './paddle-engine';
import { createPaddleWorker } from './paddle-worker-core';

// Entry of the PaddleOCR worker: a module worker of the app's own origin (worker-src 'self', no
// blob). The work is in paddle-worker-core.ts.

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<PaddleToWorker>) => void) | null;
  postMessage(message: PaddleFromWorker): void;
};
const worker = createPaddleWorker((message) => scope.postMessage(message));
// One picture at a time: the page sends the next only after an answer.
scope.onmessage = (event) => void worker.handle(event.data);
