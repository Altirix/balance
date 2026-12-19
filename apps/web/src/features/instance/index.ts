import { GROUP_CREATION_CLOSED_CODE, type GroupCreationMode } from '@balance/schema';
import { getPublic, ApiError } from '../../api/client';
import { createStore } from '../../state/store';
import { syncInputs } from '../../state/sync-status';
import { useAsyncEffect } from '../../components/useTask';

/*
 * What this server offers, asked once per page load (`GET /v1/instance`). Unknown creation mode
 * (null: not asked yet, offline, older server) reads as open, so a stale or missing answer never
 * blocks a person; a refused create (403) closes it. Demo (D36), accounts (D52) and SSO (D57) read
 * as off while unknown.
 */

export interface SsoInfo {
  name: string;
  /** SSO is the only way in. */
  only: boolean;
}

interface Instance {
  mode: GroupCreationMode | null;
  demo: boolean;
  accounts: boolean;
  sso: SsoInfo | null;
}

const UNKNOWN: Instance = { mode: null, demo: false, accounts: false, sso: null };
const instance = createStore<Instance>(UNKNOWN);

let loading: Promise<void> | null = null;

/** Never throws: no answer leaves what is known, and the next screen may ask again. */
function load(): Promise<void> {
  if (loading !== null) return loading;
  const pending = getPublic('instance')
    .then((answer) =>
      instance.set({
        mode: answer.group_creation,
        demo: answer.demo === true,
        accounts: answer.accounts === true,
        sso: answer.accounts === true ? (answer.sso ?? null) : null,
      }),
    )
    .catch(() => {
      if (loading === pending) loading = null;
    });
  loading = pending;
  return pending;
}

/** The server refused a create with 403 `group_creation_closed`: remember it for this page. */
export function markGroupCreationClosed(): void {
  instance.set((known) => ({ ...known, mode: 'operator' }));
}

export const isGroupCreationClosed = (err: unknown): boolean =>
  err instanceof ApiError && err.status === 403 && err.code === GROUP_CREATION_CLOSED_CODE;

/** For tests. */
export function resetGroupCreation(): void {
  instance.set(UNKNOWN);
  loading = null;
}

/** What is known, asking the server when the device is online and the mode is unknown. */
function useInstance(): Instance {
  const online = syncInputs.use().online;
  const known = instance.use();
  useAsyncEffect(() => {
    if (online && known.mode === null) return load();
  }, [online, known.mode]);
  return known;
}

export const useGroupCreationClosed = (): boolean => useInstance().mode === 'operator';

/** Never asks the server: the create and restore screens add no request of their own. */
export const useKnownGroupCreationClosed = (): boolean => instance.use().mode === 'operator';

export const useDemoAvailable = (): boolean => useInstance().demo;
export const useAccountsAvailable = (): boolean => useInstance().accounts;
export const useSso = (): SsoInfo | null => useInstance().sso;
