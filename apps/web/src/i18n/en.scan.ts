import type { ScanWarningCode } from '@balance/schema';
import { compare } from './en.scan-compare';
import { pdf } from './en.scan-pdf';

/** Strings of the receipt scan (F14). Merged into `en` as `scan`. */
export const scan = {
  compare,
  pdf,
  capture: {
    title: 'Read a receipt',
    intro: 'Lay the receipt flat in good light.',
    take: 'Take a photo',
    byHand: 'Enter the items by hand',
    privacy: 'The photos are uploaded to this server to be read.',
    privacyHosted: (to: string) =>
      `The photos are uploaded to this server and sent on to ${to} to be read.`,
    modeLegend: 'How should we read the receipt?',
    modeDeviceHint: 'Processed on this device, and works offline once the reader is downloaded.',
    modeServerHint: 'Better with hard receipts. Uploaded to this server to be read.',
    modeBothHint:
      'Read with on-device OCR first. After you confirm, the photos are uploaded to this server to be read, and you see both readings together.',
    modeBothHintHosted: (to: string) =>
      `Read with on-device OCR first. After you confirm, the photos are uploaded to this server and sent to ${to}, and you see both readings together.`,
    modeServerHintHosted: (to: string) =>
      `Better with hard receipts. Uploaded to this server and sent to ${to}.`,
    readerReady: 'The reader is on this device.',
    readerDownload: (mb: number) => `Getting the reader ready, about ${mb} MB, once.`,
    readerOffline:
      'The reader is not on this device yet and you are offline. Connect once to get it, or enter the items by hand.',
    readerChecking: 'Checking the reader.',
    readerUnsupported: 'The reader does not run on this device. You can enter the items by hand.',
    inputLabel: 'Photo of the receipt',
    back: 'Back to add expense',
    longReceipt: 'Long receipt?',
    /** Take a photo when a receipt can take several: the scan asks for the next after it. */
    takeSub: 'One photo, then add more',
    /** The reader's first download, under the ways to scan (board ScanReceipt). */
    readerProgress: (done: number, total: number) => `Reader ${done} of ${total} MB`,
    cameraHint: 'Guides you down a long receipt',
    cameraMissing:
      'This browser cannot open the camera from the app. Take a photo or choose one instead.',
    cameraRefused:
      'The camera is not allowed for this app. You can allow it in the settings of your browser, or take a photo or choose one instead.',
    cameraFailed: 'The camera could not start. Take a photo or choose one instead.',
  },
  camera: {
    back: 'Stop the camera and go back',
    intro:
      'Hold the phone flat over the top of the receipt. The first photo is taken by itself. Then move down slowly.',
    videoLabel: 'Live camera picture',
    starting: 'Starting the camera',
    paused: 'The camera is off while the app is in the background.',
    guidance: {
      find: 'Point the camera at the receipt',
      dark: 'Too dark. Find more light or turn on the light',
      glare: 'Glare on the receipt. Move away from the light',
      covered: 'Something covers the receipt. Move your fingers off it',
      closer: 'Move closer',
      back: 'Move back a little',
      flat: 'Hold the phone flat over the receipt',
      turn: 'Turn the phone to line up with the receipt',
      still: 'Hold still',
      blurred: 'Not sharp. Hold still or move back a little',
      hold: 'Hold still. Taking a photo',
      pan: 'Move down the receipt slowly',
      lost: 'Lost my place. Go back to the last line you see in the strip',
      full: 'That is the most photos. Tap Done',
    },
    manual: 'Auto capture is off. Tap the button to take each photo.',
    modeLabel: 'How to capture',
    modes: { sweep: 'Sweep', photos: 'Photos' },
    modeHint: {
      sweep:
        'Best for a long receipt. Tap Start with the top in view and move the phone down steadily. Tap Done at the end, or move off the receipt.',
    },
    sweep: {
      start: 'Start',
      ready: 'Put the top of the receipt in view, then tap Start',
      going: 'Move down the receipt steadily',
      slower: 'A little slower',
      lost: 'Keep going',
      finishing: 'Choosing the sharpest pieces',
      kept: (n: number) => (n === 1 ? '1 piece kept' : `${n} pieces kept`),
      stripLabel: 'Pieces kept so far',
      pieceAlt: (n: number) => `Piece ${n}`,
      slow: 'This phone is too slow to follow a sweep, so the camera takes photos one at a time instead.',
      empty: 'The sweep kept no picture of the receipt. Try again with the receipt in view.',
    },
    lastPiece: 'The last photo taken. Go back until you see its bottom line.',
    placedByReading: 'Placed by reading',
    lowResolution:
      'The camera gives a small picture. Hold the phone closer so the print is large enough to read.',
    details: {
      toggle: 'Details',
      intro: 'Copy these numbers to share how the camera saw the receipt. No picture is copied.',
      copy: 'Copy numbers',
      copied: 'Numbers copied',
      copyFailed: 'The numbers could not be copied.',
      none: 'No numbers yet',
      labels: {
        mode: 'Mode',
        fps: 'Looks per second',
        stream: 'Camera picture',
        analysis: 'Analysed picture',
        focus: 'Focus',
        sharpness: 'Sharpness',
        sharpBase: 'Sharpness baseline',
        sharpMin: 'Sharpness needed',
        motion: 'Motion',
        motionMax: 'Motion allowed',
        level: 'Relaxation step',
        goodShare: 'Share of good looks',
        reason: 'Last held back by',
        kept: 'Pieces kept',
        dropped: 'Frames dropped',
        travel: 'Travel in picture heights',
        speed: 'Picture heights a second',
        sharpRange: 'Sharpness range',
      },
    },
    taken: (n: number) => `Photo ${n} taken`,
    retaken: (n: number) => `Photo ${n} taken again`,
    stillFailed: 'The photo could not be taken. Try the button again.',
    shutter: 'Take a photo now',
    auto: 'Take photos by themselves',
    torch: 'Camera light',
    count: (n: number, max: number) => `${n} of ${max} photos`,
    progressLabel: 'Way to the next photo',
    stripLabel: 'Photos taken',
    thumbAlt: (n: number) => `Photo ${n}`,
    retaking: (n: number) => `Retake photo ${n}. Point the camera at the same part of the receipt.`,
    review: {
      title: 'Check the photos',
      intro:
        'This is how the photos line up. Retake one that is blurred or misses a part. The receipt is read from each photo, not from this picture.',
      previewAlt: 'All photos of the receipt, one under the other',
      previewNone: 'The joined picture cannot be shown on this device. The photos are below.',
      read: 'Read the receipt',
      more: 'Add more photos',
      retake: (n: number) => `Retake photo ${n}`,
      remove: (n: number) => `Remove photo ${n}`,
      cameraStopped: 'The camera stopped. You can read the photos you have, or cancel.',
    },
  },
  progress: {
    title: 'Reading the receipt',
    preparing: 'Preparing the photo',
    uploading: 'Sending the photo',
    queued: 'Waiting for a free place in the line',
    running: 'Reading the items',
    download: (mb: number, percent: number | null) =>
      percent === null
        ? `Getting the reader ready, about ${mb} MB, once`
        : `Getting the reader ready, about ${mb} MB, once (${percent}%)`,
    loading: 'Starting the reader',
    reading: (percent: number | null) =>
      percent === null
        ? 'Reading the receipt on this device'
        : `Reading the receipt on this device (${percent}%)`,
    preparingMany: (n: number) => `Preparing ${n} photos`,
    uploadingMany: (n: number) => `Sending ${n} photos`,
    note: 'This can take up to a minute. Keep this screen open.',
    noteDevice: 'This can take up to two minutes. Keep this screen open.',
    cancel: 'Cancel',
    label: 'Progress of the scan',
    photo: (index: number, count: number) => `Reading photo ${index} of ${count}`,
  },
  stitch: {
    tip: 'Overlap each photo with the last by a few lines. Any order works.',
    serverOne:
      'The external LLM on this server reads one photo. Use on-device OCR to join several photos.',
    serverMany: (max: number) =>
      `Long receipt? The external LLM reads up to ${max} photos of one receipt. Choose them all at once, or add more after the first. Start at the top of the receipt and overlap each photo with the last by a few lines.`,
    serverPhotos: (n: number) => `${n} photos`,
    serverResend: (to: string | null) =>
      to !== null
        ? `Adding, retaking, or removing a photo sends all the photos again, to the server and on to ${to}. It counts as another scan.`
        : 'Adding, retaking, or removing a photo sends all the photos to the server again. It counts as another scan.',
    shrunk:
      'The photos were too big for this server together, so we made them smaller before sending.',
    summary: (photos: number, items: number) =>
      `${photos} ${photos === 1 ? 'photo' : 'photos'}, ${items} ${items === 1 ? 'item' : 'items'}`,
    unreadable: (photo: number, why: string) => `Photo ${photo} could not be read: ${why}`,
    mergeHeading: 'What we saw when joining the photos',
    readerHeading: 'What we saw when reading the receipt',
    mergeNone: 'The photos joined with no problem.',
    photoLabel: (n: number) => `Photo ${n}`,
    couldNotRead: 'Could not be read',
    limit: (max: number) => `A receipt can have up to ${max} photos.`,
    limitDropped: (kept: number, max: number) =>
      `Only ${kept} of the photos were added. A receipt can have up to ${max} photos.`,
    editsWarning:
      'Reading again replaces the lines you see now, so your edits to the lines are lost. The description, date, category, and payer stay.',
    editsConfirm: 'Read again',
    gone: 'The photos are not kept after you leave this screen, so you cannot add one to this draft. Start over to scan again.',
  },
  failure: {
    tryAgain: 'Try again',
    byHand: 'Enter the items by hand',
    tryServer: 'Try the external LLM instead',
    tryServerHint: 'The photo is uploaded to this server to be read.',
    tryServerHintHosted: (to: string) =>
      `The photo is uploaded to this server and sent on to ${to} to be read.`,
    back: 'Back to add expense',
    quota: {
      title: 'No scans left for today',
      body: (limit: number | null, retry: string | null) =>
        `${limit === null ? 'This group has used its scans for today.' : `This group has used its ${limit} scans for today.`} ${retry === null ? 'Try again tomorrow.' : `You can scan again in ${retry}.`} You can enter the items by hand now.`,
    },
    busy: {
      title: 'The scan is busy',
      body: (retry: string | null) =>
        `Many people are scanning right now. ${retry === null ? 'Try again in a moment.' : `Try again in ${retry}.`} Or enter the items by hand.`,
    },
    too_large: {
      title: 'The photo is too big',
      body: 'The photo is too big for the scan, even after we made it smaller. Take it again a little further away, or enter the items by hand.',
    },
    photos_too_large: {
      title: 'The photos are too big together',
      body: 'The photos are too big for this server, even after we made them smaller. Remove a photo, or use on-device OCR. You can also enter the items by hand.',
    },
    too_many_photos: {
      title: 'Too many photos',
      body: 'The external LLM on this server reads fewer photos than you chose. Remove a photo and try again, or use on-device OCR. You can also enter the items by hand.',
    },
    not_image: {
      title: 'We cannot read this file',
      body: 'Pick a JPEG, PNG, or WebP photo of the receipt, or enter the items by hand.',
    },
    timeout: {
      title: 'The scan took too long',
      body: 'Try again with a clear, flat photo, or enter the items by hand.',
    },
    runtime_unavailable: {
      title: 'The scan is not working right now',
      body: 'The reading service did not answer. Try again later, or enter the items by hand.',
    },
    bad_output: {
      title: 'We could not read this receipt',
      body: 'The reading service gave an answer we cannot use. Try again with a flat, well lit photo, or enter the items by hand.',
    },
    not_receipt: {
      title: 'This does not look like a receipt',
      body: 'We found no items in the photo. Try another photo, or enter the items by hand.',
    },
    offline: {
      title: 'You are offline',
      body: 'Scanning needs a connection. Enter the items by hand now. Everything saves on this device and syncs later.',
    },
    unavailable: {
      title: 'Scanning is not available',
      body: 'This server does not scan receipts. Enter the items by hand.',
    },
    access: {
      title: 'We could not check your access',
      body: 'Open the group link again or enter the group PIN, then try again. You can also enter the items by hand.',
    },
    reader_download: {
      title: 'We could not get the reader',
      body: 'The reader files did not download. Check your connection and try again, or enter the items by hand.',
    },
    reader_offline: {
      title: 'The reader is not on this device yet',
      body: 'You are offline and the reader was never downloaded. Connect once and scan again, or enter the items by hand.',
    },
    reader_unavailable: {
      title: 'We could not read the receipt on this device',
      body: 'The reader does not run on this device. Enter the items by hand.',
    },
    reader_no_text: {
      title: 'We found no text in the photo',
      body: 'Take the photo again in good light, with the whole receipt flat in view, or enter the items by hand.',
    },
    reader_timeout: {
      title: 'Reading took too long',
      body: 'This device was too slow for this photo. Try a closer, flatter photo, or enter the items by hand.',
    },
    ...pdf.failure,
    unknown: {
      title: 'The scan did not work',
      body: 'Something went wrong. Try again, or enter the items by hand.',
    },
  },
  retry: {
    seconds: (n: number) => `about ${n} ${n === 1 ? 'second' : 'seconds'}`,
    minutes: (n: number) => `about ${n} ${n === 1 ? 'minute' : 'minutes'}`,
    hours: (n: number) => `about ${n} ${n === 1 ? 'hour' : 'hours'}`,
  },
  review: {
    heading: 'Check the receipt',
    checkTitle: 'Check these lines',
    checkHint: 'The reader was not sure about these lines of the receipt:',
    tryServer: 'Check with the external LLM',
    tryServerHint:
      'The photos and the text this phone read are uploaded to this server to be read. Lines where the two readings differ are marked.',
    tryServerHintHosted: (to: string) =>
      `The photos and the text this phone read are uploaded to this server and sent on to ${to} to be read. Lines where the two readings differ are marked.`,
    startOver: 'Start over',
    lineLabel: (n: number) => `Line ${n}`,
    adjustmentName: 'Adjustment',
    taxIncluded: 'Prices include tax',
    totalsHeading: 'What the receipt adds up to',
    titleHint: 'For example: Dinner at Luigi',
    keepPhoto: 'Keep the scanned lines',
    keepPhotoHint:
      'They are uploaded and stored on the server with the expense, so the group can view them later from the expense.',
    save: 'Save and choose who had what',
    fixErrors: 'Fix the fields marked above, then save.',
    saveFailed: 'We could not save the receipt. Your changes are still here. Try again.',
    discountTooBig: 'The discounts are more than the items. Lower the discount or add items.',
    restored: 'This draft was kept for you after you left the screen.',
    errors: {
      amountInvalid: 'Enter a number, or leave the field empty.',
      amountRange: 'This number is too big.',
      amountPrecision: (digits: number, currency: string) =>
        digits === 0
          ? `${currency} has no decimals.`
          : `At most ${digits} decimals for ${currency}.`,
    },
  },
  warnings: {
    total_mismatch: (diff: string | null) =>
      diff === null
        ? 'The scan found that the lines and the printed total differ.'
        : `The scan found a gap of ${diff} between the lines and the printed total.`,
    total_missing: 'The scan could not read the printed total.',
    no_items: 'The scan found no items.',
    items_truncated:
      'The receipt had more lines than the app can hold. The last lines are left out.',
    item_price_invalid: 'The scan could not read this price. Enter it.',
    item_name_missing: 'The scan could not read this name. Enter it.',
    item_negative_as_discount: 'A line with a minus price was moved to the discount.',
    quantity_not_whole: 'The scan could not read this quantity. We use 1.',
    currency_differs: 'The receipt seems to be in a different currency than the group.',
    currency_unknown: 'The scan could not tell the currency. Check it.',
    tax_included_unknown: 'The receipt does not say if the prices include tax. Check the switch.',
    item_amount_outlier: 'This price is far above the other lines. Check it against the receipt.',
    tax_code_unknown:
      'This line has a tax code that the tax table does not list. It shares the other tax.',
    tax_groups_mismatch: 'The tax table does not add up to the tax. Check the tax amounts.',
    tax_rate_mismatch: 'A tax amount does not match its rate. Check the tax table.',
    tax_group_net_mismatch:
      'The lines of one tax code do not add up to the tax table. Check the codes.',
    tax_group_empty:
      'The tax table lists a code that no line has. Its tax is shared over all lines.',
    tax_code_inferred: 'The tax code of this line was not readable. The tax table gave it.',
    total_excludes_tax: 'The total read was before tax. The tax was added to it.',
    item_count_mismatch: 'The number of items differs from the count on the receipt.',
    savings_mismatch: 'The coupons differ from the savings on the receipt.',
    amount_invalid: (field: string | null) =>
      field === null
        ? 'The scan could not read an amount. Check the receipt.'
        : `The scan could not read the ${field}. Check the receipt.`,
  } satisfies Record<ScanWarningCode, unknown>,
  deviceNotes: {
    low_confidence: 'The reader was not sure about some lines.',
    line_unparsed: 'Some lines look like items but could not be read as items.',
    amount_corrected: 'The reader fixed some letters in amounts. Check the prices.',
    subtotal_mismatch: 'The printed subtotal differs from the sum of the items.',
    input_truncated: 'The receipt had more text than the app reads. The rest was left out.',
  },
  itemCheck: 'The reader was not sure about this line. Check it against the receipt.',
  warningFields: {
    tax: 'tax',
    service: 'service charge',
    tip: 'tip',
    discount: 'discount',
    total: 'total',
  } as Record<string, string>,
  warningPrefix: 'From the scan:',
  warningPrefixDevice: 'From the reader:',
  rowLabels: {
    unnamedItem: 'Item',
  },
  /** The screen after a scan (boards ScanItemsList, ScanItemsKept, ScanItemsClear). */
  scanned: {
    title: 'Scanned receipt',
    count: (n: number) => (n === 1 ? '1 item' : `${n} items`),
    receipt: 'Receipt',
    readDevice: 'read with on-device OCR',
    readServer: 'read with the LLM',
    readServerHosted: (to: string) => `read by ${to}, through this server`,
    readHand: 'typed in',
    photos: 'Photos',
    photosSub: (n: number) => (n === 1 ? '1 photo' : `${n} photos`),
    compareDevice: 'Compare with on-device OCR',
    compareServer: 'Compare with the LLM',
    compareSub: 'Read it again, side by side',
    keptBadge: 'Scan',
    keptTile: (n: number, total: number) =>
      total === 1
        ? 'The scanned receipt, kept when you save'
        : `Scanned receipt picture ${n} of ${total}, kept when you save`,
    items: 'Items',
    charges: 'Charges',
    footer: 'Items',
    footerTotal: 'receipt total',
    use: 'Use these items',
    clearAll: 'Clear all',
    clearTitle: 'Clear the scanned receipt?',
    clearBody: 'The items, charges and photos go. This can’t be undone.',
    clearYes: 'Yes, clear all',
    clearClose: 'Close, keep the items',
    clearFailed: 'Something went wrong. Try again.',
    // Why a line needs a look (board ScanItemsFlags), one colour per reason.
    flags: {
      total: (amount: string) => `Maybe ${amount}?`,
      unsure: 'Hard to read',
      twice: 'Read twice?',
      differ: 'OCR and LLM differ',
      onlyServer: 'Only the LLM found this',
      onlyDevice: 'Only OCR found this',
      tax: (code: string) => `Tax ${code}?`,
    },
    add: 'Add',
    addFound: (name: string) => `Add ${name}`,
    // The places of an item on the receipt and joining lines (board ScanItemsCombine).
    places: {
      notA: (name: string) => `Not a ${name}`,
      splitAll: (n: number) => `Split all ${n}`,
      combine: 'Combine with…',
      combineWith: (name: string, price: string) => `Combine with ${name}, ${price}`,
      // Desktop: the photo pane shows the place, so the panel steps through them (ScanItemsDeskItem).
      here: (n: number, all: number) => `${n} of ${all} on the receipt`,
      previous: 'Previous place',
      next: 'Next place',
    },
    // The red total card over Use these items (board ScanItemsFlags).
    totalCheck: {
      head: (items: string, printed: string) => `Items ${items} · receipt total ${printed}`,
      less: (diff: string) => `${diff} less than the receipt.`,
      more: (diff: string) => `${diff} more than the receipt.`,
      suspect: 'Check the line in red.',
      addLine: (diff: string) => `Add an adjustment line of ${diff}`,
      useSum: 'Use the sum of the lines',
      addItem: (diff: string) => `Add an item of ${diff}`,
      unread: 'Seen on the receipt, not read as an item',
    },
    // A stretch of the receipt read twice: what removing the copy changes.
    twice: {
      title: 'Read twice?',
      now: 'Now',
      without: 'Without the copy',
      printed: 'On the receipt',
      figures: (items: number, total: string) =>
        `${items === 1 ? '1 item' : `${items} items`} · ${total}`,
      remove: 'Remove the copy',
      keep: 'Keep both',
    },
    // What each reader found (board ScanItemsReads).
    reads: 'What each reader found',
    readerDevice: 'On-device OCR',
    readerServer: 'External LLM',
    readValue: (amount: string) => `read ${amount}`,
    readNone: 'did not find it',
    useIt: 'Use',
    useRead: (reader: string) => `Use what ${reader} read`,
  },
};
