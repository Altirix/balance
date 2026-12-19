import { GROUP_CREATION_CLOSED_CODE, type GroupCreationMode } from '@balance/schema';
import { getPublic } from '../../api/client';
import { ApiError } from '../../api/client';
import { createStore } from '../../state/create-store';
import { syncInputs } from '../../state/sync-status';
import { useAsyncEffect } from '../layout/task';

/**
 * Who may create a group on this server, as far as this page knows. `null` is unknown: the
 * app has not asked yet, is offline, or the server is older and has no answer. Unknown is treated
 * as open, so a stale or missing answer never blocks a person. A refused create (403) closes it.
 */
const mode = createStore<GroupCreationMode | null>(null);

/**
 * True when the server offers the public demo group (D36), from the same answer. False while
 * unknown: the start page shows "Try the demo" only once the server said so.
 */
const demo = createStore<boolean>(false);

/** True when the server offers accounts (D52), from the same answer. False while unknown. */
const accounts = createStore<boolean>(false);

/** SSO sign-in (D57): the provider's name and whether it is the only way in. Null: none. */
export interface SsoInfo {
  name: string;
  only: boolean;
}
const sso = createStore<SsoInfo | null>(null);

let loading: Promise<void> | null = null;

/** Asks the server once for each page load. Never throws: no answer leaves the mode as it was. */
function loadGroupCreation(
  fetcher: () => Promise<{
    group_creation: GroupCreationMode;
    demo?: boolean;
    accounts?: boolean;
    sso?: SsoInfo;
  }> = () => getPublic('instance'),
): Promise<void> {
  if (loading !== null) return loading;
  const pending = fetcher()
    .then((answer) => {
      mode.set(answer.group_creation);
      demo.set(answer.demo === true);
      accounts.set(answer.accounts === true);
      sso.set(answer.accounts === true ? (answer.sso ?? null) : null);
    })
    .catch(() => {
      // Not kept: the next screen may ask again.
      if (loading === pending) loading = null;
    });
  loading = pending;
  return pending;
}

/** The server refused a create with 403 `group_creation_closed`: remember it for this page. */
export function markGroupCreationClosed(): void {
  mode.set('operator');
}

/** True when this error is the answer of a server that does not allow new groups. */
export function isGroupCreationClosed(err: unknown): boolean {
  return err instanceof ApiError && err.status === 403 && err.code === GROUP_CREATION_CLOSED_CODE;
}

/** Forget the answer. For tests. */
export function resetGroupCreation(): void {
  mode.set(null);
  demo.set(false);
  accounts.set(false);
  sso.set(null);
  loading = null;
}

/** The mode now, or null while unknown. Asks the server when the device is online. */
function useGroupCreation(): GroupCreationMode | null {
  const online = syncInputs.use().online;
  const current = mode.use();
  useAsyncEffect(() => {
    if (online && current === null) return loadGroupCreation();
  }, [online, current]);
  return current;
}

/** True when this server is known to leave group creation to its operator. Asks the server. */
export function useGroupCreationClosed(): boolean {
  return useGroupCreation() === 'operator';
}

/**
 * Same answer, but never asks the server: only what the landing screen or a refused create already
 * learned. The create and restore screens use it, so they add no request of their own.
 */
export function useKnownGroupCreationClosed(): boolean {
  return mode.use() === 'operator';
}

/**
 * True when the server offers the public demo group (D36). Asks the server like
 * `useGroupCreation`, with the same one request.
 */
export function useDemoAvailable(): boolean {
  useGroupCreation();
  return demo.use();
}

/** True when the server offers accounts (D52). Asks the server like `useGroupCreation`. */
export function useAccountsAvailable(): boolean {
  useGroupCreation();
  return accounts.use();
}

/** SSO sign-in of this server (D57), or null. Asks the server like `useGroupCreation`. */
export function useSso(): SsoInfo | null {
  useGroupCreation();
  return sso.use();
}
