import { fromOwnerPage } from '../../workers/owner-message';
import { handleRequest, isWorkerRequest } from './source';

/*
 * Module worker of the Splitwise import: parse and plan run here, off the main thread, so a file
 * of 10,000 rows (about 4 seconds of work) does not freeze the page. It loads from the app
 * origin, which the CSP allows with `worker-src 'self'`. It has no network access of its own
 * and reads nothing but the messages it gets. A message from another origin, or of another
 * shape, is dropped (claude/reviews/codeql-17-dec.md).
 */
const scope = self as unknown as {
  location: { origin: string };
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: unknown): void;
};

scope.onmessage = (event) => {
  if (!fromOwnerPage(event, scope.location.origin)) return;
  const request = event.data;
  if (!isWorkerRequest(request)) return;
  void handleRequest(request).then((response) => scope.postMessage(response));
};
