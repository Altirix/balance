import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';

/**
 * A software passkey for tests: an ES256 key, a credential ID, and a signature counter. It
 * answers WebAuthn options the way a browser does, with attestation "none". Only for tests.
 */

type Cbor = number | string | Uint8Array | Cbor[] | Map<Cbor, Cbor> | { [k: string]: Cbor };

function head(major: number, n: number): number[] {
  if (n < 24) return [(major << 5) | n];
  if (n < 0x100) return [(major << 5) | 24, n];
  if (n < 0x10000) return [(major << 5) | 25, n >> 8, n & 0xff];
  return [(major << 5) | 26, (n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

/** Minimal CBOR encoder: unsigned and negative integers, bytes, text, arrays, maps. */
function cbor(v: Cbor): number[] {
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === 'string') {
    const b = [...Buffer.from(v, 'utf8')];
    return [...head(3, b.length), ...b];
  }
  if (v instanceof Uint8Array) return [...head(2, v.length), ...v];
  if (Array.isArray(v)) return [...head(4, v.length), ...v.flatMap(cbor)];
  const entries = v instanceof Map ? [...v.entries()] : Object.entries(v);
  return [...head(5, entries.length), ...entries.flatMap(([k, x]) => [...cbor(k), ...cbor(x)])];
}

const b64url = (b: Uint8Array | Buffer | string) => Buffer.from(b).toString('base64url');
const sha256 = (b: Uint8Array | string) => createHash('sha256').update(b).digest();

/** Flags of authenticator data: user present, user verified, attested data. */
const UP = 0x01;
const UV = 0x04;
const AT = 0x40;

export interface FakePasskeyOptions {
  origin: string;
  rpId: string;
}

export class FakePasskey {
  readonly credentialId = randomBytes(16);
  private readonly key: KeyObject;
  private readonly pub: KeyObject;
  counter = 0;
  /** Sets user verification in the flags. A test can turn it off. */
  verified = true;

  constructor(private readonly site: FakePasskeyOptions) {
    const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.key = pair.privateKey;
    this.pub = pair.publicKey;
  }

  get id(): string {
    return b64url(this.credentialId);
  }

  private flags(extra: number): number {
    return UP | (this.verified ? UV : 0) | extra;
  }

  private counterBytes(): number[] {
    const n = this.counter;
    return [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
  }

  private clientData(type: string, challenge: string, origin = this.site.origin): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }), 'utf8');
  }

  /** Answer to registration options (navigator.credentials.create). */
  register(options: Record<string, unknown>, origin?: string): Record<string, unknown> {
    const challenge = String(options.challenge);
    const jwk = this.pub.export({ format: 'jwk' });
    const cose = new Map<Cbor, Cbor>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, new Uint8Array(Buffer.from(String(jwk.x), 'base64url'))],
      [-3, new Uint8Array(Buffer.from(String(jwk.y), 'base64url'))],
    ]);
    const authData = new Uint8Array([
      ...sha256(this.site.rpId),
      this.flags(AT),
      ...this.counterBytes(),
      ...new Uint8Array(16),
      0,
      this.credentialId.length,
      ...this.credentialId,
      ...cbor(cose),
    ]);
    const attestation = new Uint8Array(cbor({ fmt: 'none', attStmt: {}, authData }));
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      response: {
        clientDataJSON: b64url(this.clientData('webauthn.create', challenge, origin)),
        attestationObject: b64url(attestation),
        transports: ['internal'],
      },
      clientExtensionResults: {},
    };
  }

  /** Answer to authentication options (navigator.credentials.get). Counts up first. */
  signIn(options: Record<string, unknown>, origin?: string): Record<string, unknown> {
    this.counter += 1;
    const challenge = String(options.challenge);
    const authData = Buffer.from([
      ...sha256(this.site.rpId),
      this.flags(0),
      ...this.counterBytes(),
    ]);
    const clientData = this.clientData('webauthn.get', challenge, origin);
    const signature = sign('sha256', Buffer.concat([authData, sha256(clientData)]), this.key);
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      response: {
        clientDataJSON: b64url(clientData),
        authenticatorData: b64url(authData),
        signature: b64url(signature),
      },
      clientExtensionResults: {},
    };
  }
}
