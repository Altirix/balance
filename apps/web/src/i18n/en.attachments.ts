/** Strings of the attachment image pipeline (unit M3-08). Merged into `en` as `attachments`. */
export const attachments = {
  errors: {
    'not-image': 'This file is not a photo. Pick a JPEG, PNG, WebP, or GIF image.',
    'too-large': 'This file is too big. Pick a smaller photo.',
    dimensions: 'This photo has too many pixels. Pick a smaller photo.',
    'decode-failed': 'We could not read this photo. Try another one.',
    'encode-failed': 'We could not shrink this photo. Try another one.',
    'output-too-large': 'This photo is still too big after we shrank it. Try another one.',
    'metadata-left': 'We could not clean this photo. Try another one.',
    unsupported: 'This browser cannot prepare photos.',
  },
} as const;
