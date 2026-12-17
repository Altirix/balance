import { fromOwnerPage } from '../../../workers/owner-message';
import type { PaddleFromWorker } from './paddle-messages';
import { createPaddleWorker } from './paddle-worker-core';

// Entry of the PaddleOCR worker: a module worker of the app's own origin (worker-src 'self', no
// blob). The work is in paddle-worker-core.ts. A message from another origin is dropped; the
// core drops a message of another shape (claude/reviews/codeql-17-dec.md).

const scope = self as unknown as {
  location: { origin: string };
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: PaddleFromWorker): void;
};
const worker = createPaddleWorker((message) => scope.postMessage(message));
// One picture at a time: the page sends the next only after an answer.
scope.onmessage = (event) => {
  if (!fromOwnerPage(event, scope.location.origin)) return;
  void worker.handle(event.data);
};
