/** The views of the account screen (D52). */
export type AccountView =
  | { kind: 'home' }
  /** Scan a code: a pairing link when signed out, a device code when signed in. */
  | { kind: 'scan' }
  /** Show a code: a device code when signed out, a pairing code when signed in. */
  | { kind: 'show' }
  | { kind: 'recover' }
  /** Approve the device of a scanned device code. Signed in only. */
  | { kind: 'approve'; code: string };
