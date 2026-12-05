import { handleRequest, type WorkerRequest } from './compute';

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

scope.onmessage = (event) => {
  void handleRequest(event.data).then((response) => scope.postMessage(response));
};
