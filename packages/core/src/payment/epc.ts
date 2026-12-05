import { EPC_NAME_MAX_LENGTH, EPC_REMITTANCE_MAX_LENGTH } from './config';

/** Remove line breaks and control characters, and cut to `max` code points. */
function field(text: string, max: number): string {
  const flat = text
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return [...flat].slice(0, max).join('');
}

/**
 * The text of an EPC QR code (SEPA credit transfer, EPC069-12 version 002, UTF-8). It is a string
 * only: no QR image is made here. `amountDecimal` is the euro amount as "12.50".
 */
export function epcPayload(input: {
  name: string;
  iban: string;
  amountDecimal: string;
  remittance: string;
}): string {
  return [
    'BCD',
    '002',
    '1',
    'SCT',
    '',
    field(input.name, EPC_NAME_MAX_LENGTH),
    input.iban,
    `EUR${input.amountDecimal}`,
    '',
    '',
    field(input.remittance, EPC_REMITTANCE_MAX_LENGTH),
    '',
  ].join('\n');
}
