import type { PushKeys } from '@balance/api/store';
import { encryptFor, vapidHeader } from './encrypt';

const SEND_TIMEOUT_MS = 10_000;
/** The push service drops a message that a device did not fetch in this time. */
const KEEP_SECONDS = 24 * 3600;

interface PushDevice {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** `gone`: the device unsubscribed, so its row can go. */
export type SendResult = 'sent' | 'gone' | 'failed';

export type SendPush = (device: PushDevice, message: object) => Promise<SendResult>;

export function createSendPush(
  keys: PushKeys,
  now: () => Date,
  fetcher: typeof fetch = fetch,
): SendPush {
  return async (device, message) => {
    try {
      const response = await fetcher(device.endpoint, {
        method: 'POST',
        // Never to a host the subscription check did not see.
        redirect: 'error',
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        headers: {
          Authorization: vapidHeader(keys, device.endpoint, now()),
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
          TTL: String(KEEP_SECONDS),
        },
        body: new Uint8Array(encryptFor(device, JSON.stringify(message))),
      });
      await response.body?.cancel();
      if (response.status === 404 || response.status === 410) return 'gone';
      return response.ok ? 'sent' : 'failed';
    } catch {
      return 'failed';
    }
  };
}
