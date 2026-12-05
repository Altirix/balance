/**
 * The client key of the scan budgets (M5 review, U2). It takes the key of `clientIpKey`: an IPv4
 * address stays as it is, and an IPv6 `/64` key becomes its `/56`. A home line often gets a `/56`
 * or more, so a `/64` key would give one customer 256 or more scan budgets. The scan budgets and
 * the stream caps (M3 review, S7) use this key; the other budgets keep the `/64`. The value is a map
 * key only, never logged.
 */
export function scanIpKey(ipKey: string): string {
  const match = /^([0-9a-f]{1,4}):([0-9a-f]{1,4}):([0-9a-f]{1,4}):([0-9a-f]{1,4})::\/64$/.exec(
    ipKey,
  );
  if (match === null) return ipKey;
  const [, a, b, c, d] = match;
  const fourth = (Number.parseInt(d ?? '0', 16) & 0xff00).toString(16);
  return `${a}:${b}:${c}:${fourth}::/56`;
}
