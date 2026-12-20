import { fromOwnerPage } from '../../workers/owner-message';
import { handleRequest, isWorkerRequest } from './source';

/*
 * Parse and plan run here, off the main thread, so 10,000 rows (about 4 s) do not freeze the page.
 * Loaded from the app origin (CSP `worker-src 'self'`). A message from another origin or of
 * another shape is dropped (claude/reviews/codeql-17-dec.md).
 */
self.addEventListener('message', (event: MessageEvent<unknown>) => {
  if (!fromOwnerPage(event, self.location.origin)) return;
  const request = event.data;
  if (!isWorkerRequest(request)) return;
  // handleRequest never throws: work that fails gives a `failed` answer.
  handleRequest(request).then(
    (response) => self.postMessage(response),
    () => undefined,
  );
});
