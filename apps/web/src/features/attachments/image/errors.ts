import { en } from '../../../i18n/en';

/** Why an image was not accepted. */
export type ImageErrorCode =
  | 'not-image'
  | 'too-large'
  | 'dimensions'
  | 'decode-failed'
  | 'encode-failed'
  | 'output-too-large'
  | 'metadata-left'
  | 'unsupported';

/** Typed error of the image pipeline. The UI maps `code` to a message with `imageErrorMessage`. */
export class ImageError extends Error {
  readonly code: ImageErrorCode;

  constructor(code: ImageErrorCode, options?: { cause?: unknown }) {
    super(code, options);
    this.name = 'ImageError';
    this.code = code;
  }
}

/** Simple message for an error code. Any other error gets the decode message. */
export function imageErrorMessage(error: unknown): string {
  const code: ImageErrorCode = error instanceof ImageError ? error.code : 'decode-failed';
  return en.attachments.errors[code];
}
