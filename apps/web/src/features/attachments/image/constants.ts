import { MAX_ATTACHMENT_BYTES } from '@balance/schema';

/**
 * Longest side of a stored image in pixels (D19). The schema caps `width` and `height` of
 * `attachment.added` at the same value; a unit test keeps the two in step.
 */
export const MAX_IMAGE_SIDE = 1600;

/** WebP quality from 0 to 1. */
export const WEBP_QUALITY = 0.8;

/** JPEG quality from 0 to 1, used when the browser cannot encode WebP. */
export const JPEG_QUALITY = 0.85;

/** Factors applied to the quality, in order, when an encode is over the size limit. */
export const QUALITY_RETRY_FACTORS = [1, 0.8, 0.6] as const;

/** Bytes read from the start of a file to find its type and declared size. */
export const HEADER_BYTES = 1024 * 1024;

/** Largest input file in bytes. Phone photos are well below this. */
export const MAX_INPUT_BYTES = 25 * 1024 * 1024;

/** Largest declared width or height of an input image, checked before the full decode. */
export const MAX_INPUT_SIDE = 16_384;

/** Largest declared pixel count of an input image (100 megapixels). Guards against decode bombs. */
export const MAX_INPUT_PIXELS = 100_000_000;

/** Largest output file in bytes (the upload limit of the API). */
export const MAX_OUTPUT_BYTES = MAX_ATTACHMENT_BYTES;
