import { fromOwnerPage } from '../../../workers/owner-message';
import type { PaddleFromWorker } from './paddle-messages';
import { createPaddleWorker } from './paddle-worker-core';

// A module worker of the app's own origin (worker-src 'self'). A message from another origin is
// dropped; the core drops a message of another shape (claude/reviews/codeql-17-dec.md).

const worker = createPaddleWorker((message: PaddleFromWorker) => self.postMessage(message));
self.onmessage = (event: MessageEvent<unknown>) => {
  if (!fromOwnerPage(event, self.location.origin)) return;
  worker.handle(event.data).catch(() => undefined);
};
