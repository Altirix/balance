import {
  PushKind,
  PushStatusResponse,
  RemindResponse,
  type RemindRequest,
  type SubscribePushRequest,
} from '@balance/schema';
import { call, groupPath } from '../../api/client';
import { liveQuery, useLiveQuery } from '../../db/live';
import { getDb, type BalanceDb, type GroupRow } from '../../db/store';

import { changeOf } from '../../group/events';
import { queueEvents } from '../../group/queue';

export { shareText } from '../../group/link';

/*
 * Push notifications of this device (D61), group by group. What the person picked is on the group
 * row (`push_kinds`); the server holds the same with the browser's subscription. `startPush` sends
 * it again when the app opens, so a new link, PIN, member or browser subscription catches up.
 */

export const PUSH_KINDS = PushKind.options;

const parseStatus = (json: unknown) => PushStatusResponse.safeParse(json).data;
const pushStatus = (row: GroupRow) =>
  call(groupPath(row.group_id, 'push'), parseStatus, { auth: row });

/**
 * Whether this browser can show notifications: `install` is an iPhone or iPad where Balance is
 * not on the Home Screen, `blocked` a person who said no to the browser's question.
 */
export type PushSupport = 'ready' | 'install' | 'blocked' | 'none';

export function pushSupport(): PushSupport {
  if ('PushManager' in window && 'Notification' in window && 'serviceWorker' in navigator) {
    return Notification.permission === 'denied' ? 'blocked' : 'ready';
  }
  return 'standalone' in navigator && navigator.standalone === false ? 'install' : 'none';
}

const bytesOf = (key: string) =>
  Uint8Array.from(atob(key.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

const registered = () => navigator.serviceWorker.getRegistration();

/** The browser's subscription for the server's key, made when there is none. */
async function browserSubscription(publicKey: string): Promise<PushSubscription> {
  const manager = (await registered())?.pushManager;
  if (manager === undefined) throw new Error('No service worker');
  const known = await manager.getSubscription();
  const key = bytesOf(publicKey);
  const old = known?.options.applicationServerKey;
  if (known && old && new Uint8Array(old).every((byte, i) => byte === key[i])) return known;
  // Another server's key, such as after a database that was made again.
  await known?.unsubscribe();
  return manager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
}

async function subscribe(row: GroupRow, kinds: readonly PushKind[]): Promise<void> {
  const { public_key: publicKey } = await pushStatus(row);
  const { endpoint, keys } = (await browserSubscription(publicKey)).toJSON();
  const body = {
    member_id: row.selected_member_id,
    endpoint,
    p256dh: keys?.p256dh,
    auth: keys?.auth,
    kinds,
  } satisfies { [K in keyof SubscribePushRequest]: unknown };
  await call(groupPath(row.group_id, 'push'), parseStatus, { method: 'POST', auth: row, body });
}

/** The server forgets this device for one group. The browser keeps its subscription for others. */
async function unsubscribe(row: GroupRow): Promise<void> {
  const subscription = await (await registered())?.pushManager.getSubscription();
  if (!subscription) return;
  await call(groupPath(row.group_id, 'push', 'remove'), parseStatus, {
    method: 'POST',
    auth: row,
    body: { endpoint: subscription.endpoint },
  });
}

/** What this device is told about in a group, live; undefined while it loads. */
export const usePushKinds = (groupId: string): readonly PushKind[] | undefined =>
  useLiveQuery(async () => (await getDb().groups.get(groupId))?.push_kinds ?? [], [groupId]);

/** Turns one kind on or off. `blocked` when the person says no to the browser's question. */
export async function setPushKind(
  groupId: string,
  kind: PushKind,
  on: boolean,
): Promise<'saved' | 'blocked'> {
  if (on && (await Notification.requestPermission()) !== 'granted') return 'blocked';
  const row = await getDb().groups.get(groupId);
  if (row === undefined) throw new Error('Unknown group');
  const before = row.push_kinds ?? [];
  const kinds = PUSH_KINDS.filter((k) => (k === kind ? on : before.includes(k)));
  await (kinds.length === 0 ? unsubscribe(row) : subscribe(row, kinds));
  await getDb().groups.update(groupId, { push_kinds: kinds });
  return 'saved';
}

/** Turns the group's own weekly reminders to pay on or off, for everyone in it (D63). */
export async function setPayReminders(groupId: string, on: boolean): Promise<void> {
  const memberId = (await getDb().groups.get(groupId))?.selected_member_id;
  if (!memberId) throw new Error('Unknown member');
  await queueEvents({ groupId, memberId }, ({ group }) => {
    if (group === null) throw new Error('Unknown group');
    const { name, time_zone } = group.data;
    return changeOf('group', 'updated', group, { name, time_zone, pay_reminders: on });
  });
}

/** Before the group leaves this device. Offline it stays: the next message finds no group here. */
export async function forgetPush(groupId: string): Promise<void> {
  const row = await getDb().groups.get(groupId);
  if (row?.push_kinds?.length) await unsubscribe(row).catch(() => undefined);
}

/** Sends each group's subscription when the app opens, and again when its access changes. */
export function startPush(db: BalanceDb = getDb()): void {
  if (pushSupport() !== 'ready') return;
  const sent = new Map<string, string>();
  liveQuery(() => db.groups.toArray()).subscribe({
    next: (rows) => {
      for (const row of rows) {
        const kinds = row.push_kinds ?? [];
        if (kinds.length === 0 || row.selected_member_id === null) continue;
        const access = [row.token, row.grant, row.selected_member_id].join();
        if (sent.get(row.group_id) === access || Notification.permission !== 'granted') continue;
        sent.set(row.group_id, access);
        // Offline, or no access now: the next open tries again.
        subscribe(row, kinds).catch(() => undefined);
      }
    },
  });
}

/** A tap on a notification while Balance is open: `go` opens its path here (public/push-sw.js). */
export function watchNotificationTaps(go: (path: string) => void): void {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', ({ data }: MessageEvent<unknown>) => {
    if (typeof data !== 'object' || data === null || !('open' in data)) return;
    if (typeof data.open === 'string' && data.open.startsWith('/open/')) go(data.open);
  });
}

/** Whether a member has a device that takes reminders. */
export async function canRemind(groupId: string, memberId: string): Promise<boolean> {
  const row = await getDb().groups.get(groupId);
  if (row === undefined) return false;
  const { reachable } = await pushStatus(row);
  return reachable.some((id) => id === memberId);
}

/** Asks a member to pay with a notification. At most one a day reaches them. */
export async function sendReminder(
  groupId: string,
  from: string,
  to: string,
): Promise<RemindResponse['result']> {
  const row = await getDb().groups.get(groupId);
  if (row === undefined) throw new Error('Unknown group');
  const reply = await call(
    groupPath(groupId, 'members', to, 'remind'),
    (json) => RemindResponse.safeParse(json).data,
    {
      method: 'POST',
      auth: row,
      body: { from_member_id: from } satisfies { [K in keyof RemindRequest]: string },
    },
  );
  return reply.result;
}
