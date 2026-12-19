import { getPublic } from '../../api/client';
import { storePendingLink } from '../../app/link-token';
import { getDb, type BalanceDb } from '../../db/store';

/**
 * "Try the demo" (D36): asks the server for the link of the current demo group and stores it as
 * the pending link, as if the member opened it. The join screen (`/g`) then opens it like any
 * group link. Returns false when the server gave no link.
 */
export async function openDemo(
  fetcher = () => getPublic('demo'),
  db: BalanceDb = getDb(),
): Promise<boolean> {
  try {
    const demo = await fetcher();
    await storePendingLink({ token: demo.token, groupId: demo.group_id }, db);
    return true;
  } catch {
    return false;
  }
}
