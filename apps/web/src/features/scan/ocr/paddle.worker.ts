import { fromOwnerPage } from '../../../workers/owner-message';
import type { PaddleFromWorker } from './paddle-messages';
import { createPaddleWorker } from './paddle-worker-core';

// Entry of the PaddleOCR worker: a module worker of the app's own origin (worker-src 'self', no
// blob). The work is in paddle-worker-core.ts. A message from another origin is dropped; the
// core drops a message of another shape (claude/reviews/codeql-17-dec.md).

const post = (message: PaddleFromWorker) => self.postMessage(message);
const worker = createPaddleWorker(post);
// One picture at a time: the page sends the next only after an answer. `handle` answers its own
// failures with an error message, so nothing is left to catch.
self.onmessage = (event: MessageEvent<unknown>) => {
  if (!fromOwnerPage(event, self.location.origin)) return;
  worker.handle(event.data).catch(() => undefined);
};
