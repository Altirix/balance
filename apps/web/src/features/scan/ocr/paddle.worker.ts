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
// No origin check (CodeQL js/missing-origin-check, dismissed as a false positive): this is a
// dedicated worker. Only the Worker object made in paddle-engine.ts can post to it, that object
// is never shared or transferred, and `event.origin` is empty in a dedicated worker. See
// claude/reviews/codeql-17-dec.md.
scope.onmessage = (event) => void worker.handle(event.data);
