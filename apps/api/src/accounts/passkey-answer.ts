import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import { z } from 'zod/mini';

/*
 * The browser's answer to a passkey challenge, in the JSON form of `@simplewebauthn/server`. The
 * request schema takes the answer as any object; these check its shape before the library reads
 * it. The library checks every value itself (challenge, origin, signature).
 */

const Base64Url = z.string();

const Credential = {
  id: Base64Url,
  rawId: Base64Url,
  authenticatorAttachment: z.optional(z.enum(['cross-platform', 'platform'])),
  clientExtensionResults: z.looseObject({}),
  type: z.literal('public-key'),
};

const RegistrationAnswer = z.looseObject({
  ...Credential,
  response: z.looseObject({
    clientDataJSON: Base64Url,
    attestationObject: Base64Url,
    authenticatorData: z.optional(Base64Url),
    transports: z.optional(z.array(z.string())),
    publicKeyAlgorithm: z.optional(z.number()),
    publicKey: z.optional(Base64Url),
  }),
});

const AuthenticationAnswer = z.looseObject({
  ...Credential,
  response: z.looseObject({
    clientDataJSON: Base64Url,
    authenticatorData: Base64Url,
    signature: Base64Url,
    userHandle: z.optional(Base64Url),
  }),
});

/** The answer of a registration, or null when it does not have the shape. */
export function registrationAnswer(answer: unknown): RegistrationResponseJSON | null {
  const parsed = RegistrationAnswer.safeParse(answer);
  return parsed.success ? parsed.data : null;
}

/** The answer of a sign-in, or null when it does not have the shape. */
export function authenticationAnswer(answer: unknown): AuthenticationResponseJSON | null {
  const parsed = AuthenticationAnswer.safeParse(answer);
  return parsed.success ? parsed.data : null;
}
