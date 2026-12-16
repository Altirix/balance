/** 10 to the power `n` as a `bigint`. `n` is 0 or more. */
export function pow10(n: number): bigint {
  return 10n ** BigInt(n);
}
