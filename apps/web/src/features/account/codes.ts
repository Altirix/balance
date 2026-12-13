import { RECOVERY_CODE_ALPHABET, RECOVERY_CODE_LENGTH } from '@balance/schema';

/**
 * A new recovery code (D51): 25 symbols of 32, so 125 random bits. 256 is a multiple of 32, so
 * the low five bits of a random byte pick a symbol with no bias.
 */
export function newRecoveryCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(RECOVERY_CODE_LENGTH));
  return Array.from(bytes, (b) => RECOVERY_CODE_ALPHABET[b & 31]).join('');
}
