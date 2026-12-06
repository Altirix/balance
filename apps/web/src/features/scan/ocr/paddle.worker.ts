import { createPaddleWorker } from './paddle-worker-core';
import type { PaddleFromWorker, PaddleToWorker } from './paddle-protocol';

/*
 * Entry of the PaddleOCR worker (D33). A module worker of the app's own origin (worker-src
 * 'self', no blob). The work is in paddle-worker-core.ts.
 */

interface WorkerScope {
  onmessage: ((event: MessageEvent<PaddleToWorker>) => void) | null;
  postMessage(message: PaddleFromWorker): void;
}

const scope = self as unknown as WorkerScope;
const worker = createPaddleWorker((message) => scope.postMessage(message));
// One picture at a time: the page sends the next only after an answer.
scope.onmessage = (event) => void worker.handle(event.data);
