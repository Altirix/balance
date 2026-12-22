import { StoredEvent } from '@balance/schema';
import saved from './saved/logs.json';

/**
 * Logs that groups may hold on a server today (saved-logs.test.ts). Together they have every
 * event type, so a check that must hold for each type walks them.
 */
export const SAVED_LOGS: readonly StoredEvent[][] = saved.map((log) =>
  log.map((event) => StoredEvent.parse(event)),
);
