/*
 * The sender check of every module worker of the app. A dedicated worker gets messages only from
 * the page that made it: the browser gives those an empty `origin` (some give the page's own
 * origin). Any other origin means the code runs somewhere it was never meant to, for example as
 * a window message handler, so the message is dropped.
 */

/** Whether a message comes from the page of the app's own origin that made this worker. */
export function fromOwnerPage(event: MessageEvent, ownOrigin: string): boolean {
  return event.origin === '' || event.origin === ownOrigin;
}

/** A whole number id of a request, which pairs it with its answer. */
export function isRequestId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export { isRecord } from '@balance/core';
