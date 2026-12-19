import type { DemoInfo } from '@balance/schema';
import { getPublic } from '../../api/client';
import { storePendingLink } from '../../app/link-token';
import { getDb, type BalanceDb } from '../../db/store';
import { useGroupSession } from '../../group/session';

/*
 * The public demo group (D36). Its reset facts come from the group row, saved when the device
 * opened the group, so they work offline too.
 */

export function useDemoInfo(): DemoInfo | null {
  const session = useGroupSession();
  if (session.status !== 'ready' && session.status !== 'no-member') return null;
  return session.group.demo ?? null;
}

export const useIsDemoGroup = (): boolean => useDemoInfo() !== null;

/** "7 Dec 2026, 18:00", in this device's zone. */
export function formatDemoReset(iso: string, locale?: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(at);
}

/**
 * "Try the demo": stores the demo group's link as the pending link, as if the member opened it;
 * the join screen (`/g`) then opens it. False when the server gave no link.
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
