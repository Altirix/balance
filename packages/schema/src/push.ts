import { z } from 'zod/mini';
import { MemberId } from './ids';
import { MAX_MEMBERS_PER_GROUP } from './limits';

/**
 * Push notifications (D61): a device subscribes for one member of a group. The server encrypts
 * each message for the device (RFC 8291), so the browser's push service cannot read it.
 */

/** What a device can be told about. */
export const PushKind = z.enum(['expenses', 'payments', 'reminders']);
export type PushKind = z.infer<typeof PushKind>;

/**
 * The push services of the browsers. The server only ever sends to these hosts, so a subscription
 * cannot point it at another address.
 */
const PUSH_HOST =
  /^(?:fcm\.googleapis\.com|jmt17\.google\.com|(?:[a-z0-9-]+\.)+(?:push\.services\.mozilla|push\.apple|notify\.windows)\.com)$/;

function isPushEndpoint(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  const plain = url.port === '' && url.username === '' && url.password === '' && url.hash === '';
  return url.protocol === 'https:' && plain && PUSH_HOST.test(url.hostname);
}

export const PushEndpoint = z
  .string()
  .check(
    z.maxLength(1024, { abort: true }),
    z.refine(isPushEndpoint, 'Expected the address of a browser push service'),
  );

const base64url = (length: number) =>
  z.string().check(z.length(length, { abort: true }), z.regex(/^[A-Za-z0-9_-]+$/));

/** Body of `POST /v1/groups/{id}/push`. The same endpoint again replaces what was stored. */
export const SubscribePushRequest = z.strictObject({
  member_id: MemberId,
  endpoint: PushEndpoint,
  /** The device's public key: 65 bytes. */
  p256dh: base64url(87),
  /** The device's shared secret: 16 bytes. */
  auth: base64url(22),
  kinds: z.array(PushKind).check(z.minLength(1), z.maxLength(PushKind.options.length)),
});
export type SubscribePushRequest = z.infer<typeof SubscribePushRequest>;

/** Body of `POST /v1/groups/{id}/push/remove`. */
export const RemovePushRequest = z.strictObject({ endpoint: PushEndpoint });
export type RemovePushRequest = z.infer<typeof RemovePushRequest>;

/** Answer of `GET /v1/groups/{id}/push`, and of the two changes above. */
export const PushStatusResponse = z.object({
  /** The server's key, which the browser asks for to subscribe. */
  public_key: z.string(),
  /** Members with a device that takes reminders. */
  reachable: z.array(MemberId).check(z.maxLength(MAX_MEMBERS_PER_GROUP)),
});
export type PushStatusResponse = z.infer<typeof PushStatusResponse>;

/** Body of `POST /v1/groups/{id}/members/{memberId}/remind`: who asks. */
export const RemindRequest = z.strictObject({ from_member_id: MemberId });
export type RemindRequest = z.infer<typeof RemindRequest>;

/** `recent`: the member was reminded in the last day. `off`: no device takes reminders. */
export const RemindResponse = z.object({ result: z.enum(['sent', 'recent', 'off']) });
export type RemindResponse = z.infer<typeof RemindResponse>;
