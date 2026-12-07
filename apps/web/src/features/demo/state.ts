import type { DemoInfo } from '@balance/schema';
import { useGroupSession } from '../../group/session';

/**
 * The reset facts of the open group when it is the public demo group (D36), else null. They come
 * from the group row, saved when the device opened the group, so they work offline too.
 */
export function useDemoInfo(): DemoInfo | null {
  const session = useGroupSession();
  if (session.status !== 'ready' && session.status !== 'no-member') return null;
  return session.group.demo ?? null;
}

/** True when the open group is the public demo group. */
export function useIsDemoGroup(): boolean {
  return useDemoInfo() !== null;
}

/** The next reset as a short date and time of this device, for example "7 Dec 2026, 18:00". */
export function formatDemoReset(iso: string, locale?: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(at);
}
