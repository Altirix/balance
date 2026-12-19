/** Strings of the attachment image pipeline and the photo screens. Merged into `en` as `attachments`. */
export const attachments = {
  errors: {
    'not-image':
      'This file is not a photo or a PDF. Pick a JPEG, PNG, WebP, or GIF image, or a PDF.',
    'too-large': 'This file is too big. Pick a smaller photo.',
    dimensions: 'This photo has too many pixels. Pick a smaller photo.',
    'decode-failed': 'We could not read this photo. Try another one.',
    'encode-failed': 'We could not shrink this photo. Try another one.',
    'output-too-large': 'This photo is still too big after we shrank it. Try another one.',
    'metadata-left': 'We could not clean this photo. Try another one.',
    unsupported: 'This browser cannot prepare photos.',
    'pdf-too-large': 'This PDF is over 5 MB. Pick a smaller one.',
    'pdf-active':
      'This PDF holds scripts, actions or attached files, so it cannot be kept. Print it to a new PDF and pick that one.',
    'pdf-locked': 'This PDF is locked with a password. Pick a copy without one.',
    'pdf-damaged': 'We could not read this PDF. It may be damaged. Try another one.',
  },
  section: {
    title: 'Photos',
    /** The title when a PDF (a bill) is among the photos. */
    titleFiles: 'Photos · Files',
    add: 'Add a photo',
    take: 'Take photo',
    empty: 'No photos yet.',
    limit: (max: number) => `You can add up to ${max} photos. Remove one to add another.`,
    saveFailed: 'We could not keep this photo on this device. Try again.',
    draftNote: 'Photos upload after you save the expense.',
    draftNoteSettlement: 'Photos upload after you mark the payment as paid.',
    open: (n: number, total: number) => `Open photo ${n} of ${total}`,
    openPdf: (n: number, total: number) => `Open PDF ${n} of ${total}`,
  },
  /** A PDF attachment, such as a bill: its first page on the tile, its pages in the sheet. */
  pdf: {
    kind: 'PDF',
    page: (n: number, total: number) => `Page ${n} of ${total}`,
    alt: (n: number, total: number) => `PDF, page ${n} of ${total}`,
    download: 'Download PDF',
    loading: 'Loading PDF',
    failed: 'We could not show this PDF. Download it to open it in another app.',
    confirmTitle: 'Remove this PDF?',
    confirmBody:
      'The PDF is hidden from this expense. For 30 days a member can bring it back by undoing the change in the activity log. After that it is deleted.',
    confirmBodySettlement:
      'The PDF is hidden from this payment. For 30 days a member can bring it back by undoing the change in the activity log. After that it is deleted.',
    keep: 'Keep PDF',
  },
  states: {
    draft: 'Saves with the expense',
    draftSettlement: 'Saves with the payment',
    queued: 'Waiting',
    uploading: 'Uploading',
    uploaded: 'Sent',
    failed: 'Not sent',
  },
  notice: {
    instanceFull: 'The server has no room for photos right now. We will try again later.',
    groupFull:
      'This group has no room on the server for more photos. They wait on this device and go out once the host raises the group limit.',
  },
  failure: {
    quota:
      'This group has no room on the server for more photos. Ask the host to raise the group limit.',
    too_large: 'This photo is too big for the server. Remove it and pick a smaller one.',
    unsupported:
      'The server does not accept this kind of file. Remove it and pick a JPEG or WebP photo.',
    invalid: 'The server could not use this photo. Remove it and pick another one.',
    conflict: 'The server already has a different file for this photo. Remove it and add it again.',
    rejected: 'The server refused this photo. Remove it and pick another one.',
    missing_file: 'This photo is no longer on this device. Remove it and add it again.',
  },
  removeN: (n: number) => `Remove photo ${n}`,
  /** A photo picked for a payment, on Settle up (board SettleUpPhoto). */
  added: 'Photo added',
  confirm: {
    title: 'Remove this photo?',
    body: 'The photo is hidden from this expense. For 30 days a member can bring it back by undoing the change in the activity log. After that it is deleted.',
    bodySettlement:
      'The photo is hidden from this payment. For 30 days a member can bring it back by undoing the change in the activity log. After that it is deleted.',
    yes: 'Yes, remove it',
    no: 'Keep photo',
    failed: 'We could not remove this photo. Try again.',
  },
  viewer: {
    title: 'Photo',
    previous: 'Previous',
    retake: (n: number) => `Retake photo ${n}`,
    remove: 'Remove',
    counter: (n: number, total: number) => `${n} of ${total}`,
    loading: 'Loading photo',
    unavailable: 'This photo is not available.',
    loadFailed: 'We could not load this photo. Check your connection and try again.',
    retryLoad: 'Try loading again',
    alt: 'Photo of the receipt or expense',
    /** The button over the page that opens it full screen to zoom. */
    enlarge: 'Enlarge',
  },
  thumb: {
    unavailable: 'Not available',
    loadFailed: 'Could not load',
  },
} as const;
