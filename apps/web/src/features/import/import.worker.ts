import { handleRequest, type WorkerRequest } from './source';

/*
 * Module worker of the Splitwise import: parse and plan run here, off the main thread, so a file
 * of 10,000 rows (about 4 seconds of work) does not freeze the page. It loads from the app
 * origin, which the CSP allows with `worker-src 'self'`. It has no network access of its own
 * and reads nothing but the messages it gets.
 */
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: unknown): void;
};

// No origin check (CodeQL js/missing-origin-check, dismissed as a false positive): this is a
// dedicated worker. Only the Worker object made in runner.ts can post to it, that object is
// never shared or transferred, and `event.origin` is empty in a dedicated worker. See
// claude/reviews/codeql-17-dec.md.
scope.onmessage = (event) => {
  void handleRequest(event.data).then((response) => scope.postMessage(response));
};
