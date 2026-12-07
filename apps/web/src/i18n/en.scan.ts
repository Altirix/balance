import type { ScanWarningCode } from '@balance/schema';
import { compare } from './en.scan-compare';
import { pdf } from './en.scan-pdf';

/** Strings of the receipt scan (F14). Merged into `en` as `scan`. */
export const scan = {
  compare,
  pdf,
  entry: {
    button: 'Scan receipt',
    hint: 'Take a photo and we read the items for you.',
  },
  capture: {
    title: 'Scan receipt',
    intro: 'Lay the receipt flat in good light. Take a photo of the whole receipt.',
    take: 'Take a photo',
    byHand: 'Enter the items by hand',
    privacy: 'The photo is read by the server of this app. The server does not keep it.',
    privacyHosted:
      "Your photos go to the server of this group. From there they go to Anthropic's Claude API to be read. Receipts can show personal details, such as part of a card number. Reading on this device keeps the photos on your phone.",
    privacyDevice: 'The photo is read on this device. It is not sent anywhere.',
    modeLegend: 'How should we read the receipt?',
    modeDevice: 'Read on this device',
    modeDeviceHint: 'Private. Works offline once the reader is on this device.',
    modeServer: 'Read on the server (better with hard receipts)',
    modeServerHint: 'The photo goes to the server of this app. The server does not keep it.',
    modeServerHintHosted:
      "The photos go to the server of this group, and from there to Anthropic's Claude API.",
    readerReady: 'The reader is on this device.',
    readerDownload: (mb: number) => `Getting the reader ready, about ${mb} MB, once.`,
    readerOffline:
      'The reader is not on this device yet and you are offline. Connect once to get it, or enter the items by hand.',
    readerChecking: 'Checking the reader.',
    readerUnsupported: 'The reader does not run on this device. You can enter the items by hand.',
    inputLabel: 'Photo of the receipt',
    inputLabelMany: 'Photos of the receipt',
    back: 'Back to add expense',
    longReceipt:
      'Long receipt? Read one photo, then add more. You can also choose several at once.',
    camera: 'Scan with camera',
    cameraHint:
      'The camera guides you down a long receipt and takes the photos by itself. They stay on this device.',
    cameraHintServer:
      'The camera guides you down a long receipt and takes the photos by itself. They are sent when you read the receipt.',
    cameraMissing:
      'This browser cannot open the camera from the app. Take a photo or choose one instead.',
    cameraRefused:
      'The camera is not allowed for this app. You can allow it in the settings of your browser, or take a photo or choose one instead.',
    cameraFailed: 'The camera could not start. Take a photo or choose one instead.',
  },
  camera: {
    title: 'Scan with camera',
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
      photos: 'One photo at a time. The camera takes each one by itself, or tap the button.',
    },
    sweep: {
      start: 'Start',
      done: 'Done',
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
    ringLabel: 'Way to the automatic photo',
    details: {
      toggle: 'Details',
      intro:
        'These numbers stay on this device. Copy them to share how the camera saw the receipt. No picture is copied.',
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
    done: 'Done',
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
      cancel: 'Cancel',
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
    noteHosted:
      "The photos are sent to the server and on to Anthropic's Claude API. This can take up to a minute. Keep this screen open.",
    noteDevice:
      'This can take up to two minutes. The photo stays on this device. Keep this screen open.',
    cancel: 'Cancel',
    label: 'Progress of the scan',
    photo: (index: number, count: number) => `Reading photo ${index} of ${count}`,
  },
  stitch: {
    tip: 'Overlap each photo with the last by a few lines. Any order works.',
    serverOne: 'Reading on the server takes one photo. Read on this device to join several photos.',
    serverMany: (max: number) =>
      `Long receipt? Reading on the server takes up to ${max} photos of one receipt. Choose them all at once, or add more after the first. Start at the top of the receipt and overlap each photo with the last by a few lines.`,
    serverPhotos: (n: number) => `${n} photos`,
    serverResend: (hosted: boolean) =>
      hosted
        ? "Adding, retaking, or removing a photo sends all the photos again, to the server and on to Anthropic's Claude API. It counts as another scan."
        : 'Adding, retaking, or removing a photo sends all the photos to the server again. It counts as another scan.',
    shrunk:
      'The photos were too big for this server together, so we made them smaller before sending.',
    heading: 'Photos of this receipt',
    summary: (photos: number, items: number) =>
      `${photos} ${photos === 1 ? 'photo' : 'photos'}, ${items} ${items === 1 ? 'item' : 'items'}`,
    unreadable: (photo: number, why: string) => `Photo ${photo} could not be read: ${why}`,
    mergeHeading: 'What we saw when joining the photos',
    readerHeading: 'What we saw when reading the receipt',
    mergeNone: 'The photos joined with no problem.',
    joinedNote:
      'This receipt has no item codes, so the photos were joined in the order they are listed. A line that two photos share can show twice. Check the items.',
    photoLabel: (n: number) => `Photo ${n}`,
    thumbAlt: (n: number) => `Photo ${n} of the receipt`,
    addCamera: 'Add another photo',
    addGallery: 'Add photos from the gallery',
    retake: (n: number) => `Retake photo ${n}`,
    remove: (n: number) => `Remove photo ${n}`,
    couldNotRead: 'Could not be read',
    limit: (max: number) => `A receipt can have up to ${max} photos.`,
    limitDropped: (kept: number, max: number) =>
      `Only ${kept} of the photos were added. A receipt can have up to ${max} photos.`,
    editsWarning:
      'Reading again replaces the lines you see now, so your edits to the lines are lost. The description, date, category, and payer stay.',
    editsConfirm: 'Read again',
    editsCancel: 'Keep my edits',
    gone: 'The photos are not kept after you leave this screen, so you cannot add one to this draft. Start over to scan again.',
  },
  failure: {
    tryAgain: 'Try again',
    byHand: 'Enter the items by hand',
    tryServer: 'Try the server instead',
    tryServerHintHosted:
      "The server sends the photo on to Anthropic's Claude API to be read. Receipts can show personal details, such as part of a card number.",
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
      body: 'The photos are too big for this server, even after we made them smaller. Remove a photo, or read the receipt on this device. You can also enter the items by hand.',
    },
    too_many_photos: {
      title: 'Too many photos',
      body: 'This server reads fewer photos than you chose. Remove a photo and try again, or read the receipt on this device. You can also enter the items by hand.',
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
    back: 'Back',
    introScan:
      'We read this from the photo. Check every line against the receipt and fix what is wrong.',
    introDevice:
      'We read this on this device. The photo was not sent anywhere. Check every line against the receipt and fix what is wrong.',
    pathDevice: 'Read on this device',
    pathServer: 'Read on the server',
    pathServerHosted: "Read by Anthropic's Claude API, through the server",
    checkTitle: 'Check these lines',
    checkHint: 'The reader was not sure about these lines of the receipt:',
    serverOffer: 'This photo was hard to read. The server may read it better.',
    tryServer: 'Try the server instead',
    tryServerHint:
      'The photo goes to the server of this app, which does not keep it. This replaces the draft.',
    tryServerHintHosted:
      "The photo goes to the server of this group and from there to Anthropic's Claude API to be read. Receipts can show personal details, such as part of a card number. This replaces the draft. Reading on this device keeps the photo on your phone.",
    introHand: 'Enter each line of the receipt. Next you choose who had what.',
    startOver: 'Start over',
    startOverHint: 'Throw this draft away and go back to add expense.',
    sectionItems: 'Items',
    itemName: 'Item name',
    itemQuantity: 'Quantity',
    itemPrice: 'Price',
    quantityInvalid: 'Quantity: enter a whole number from 1.',
    nameInvalid: 'Name: this text has a character that is not allowed.',
    lineLabel: (n: number) => `Line ${n}`,
    discountLabel: (n: number) => `Discount line ${n}`,
    deleteLine: (name: string) => `Delete ${name}`,
    duplicates: {
      title: 'Lines that may be read twice',
      message: (copyFrom: number, copyTo: number, firstFrom: number, firstTo: number) =>
        `Lines ${copyFrom} to ${copyTo} read the same as lines ${firstFrom} to ${firstTo}. Two photos may show the same part of the receipt.`,
      mark: 'May be read twice',
      remove: 'Remove the duplicates',
      now: 'Now',
      without: 'Without them',
      totalAgrees: 'the total agrees',
      totalDiffers: (diff: string) => `the total is ${diff} off`,
      noTotal: 'no printed total to check',
      items: (n: number, printed: number | null) =>
        printed === null ? `${n} items` : `${n} items, ${printed} printed`,
      backed: 'The printed numbers agree with the list without them.',
      kept: 'The printed numbers agree with the list as it is. The same items may have been bought twice.',
      unsure: 'The printed numbers do not settle it. Check the photos.',
      removed: (n: number) => `${n} lines removed. The totals are checked again.`,
    },
    addLine: 'Add line',
    addDiscount: 'Add discount line',
    maxLines: 'This is the most lines a receipt can have.',
    discountHint: 'Enter the discount as a positive amount. It lowers the total.',
    itemCoupon: 'Coupon',
    couponInvalid: 'Coupon: enter a number, or leave the field empty.',
    couponTooBig: 'Coupon: it is more than the price of the line.',
    /** The chip of a line: the tax code, or the word for no code. */
    taxChipNone: 'no tax code',
    taxChipLabel: (name: string, code: string | null) =>
      code === null
        ? `Tax code of ${name}: none. Tap to change.`
        : `Tax code of ${name}: ${code}. Tap to change.`,
    taxChipTitle: 'Tap to change the tax code',
    moreOptions: 'Quantity and details',
    lineDetails: (name: string) => `Quantity and coupon of ${name}`,
    linesCurrency: (currency: string) => `Prices in ${currency}`,
    barIncomplete: 'Fix the marked lines to see the total.',
    barNoTotal: (sum: string) => `Adds up to ${sum}. No printed total.`,
    barMatch: (sum: string, stated: string) => `Adds up to ${sum}. Receipt total ${stated}.`,
    barMismatch: (sum: string, stated: string, diff: string, higher: boolean) =>
      `Adds up to ${sum}. Receipt total ${stated}, ${diff} ${higher ? 'more' : 'less'}.`,
    fixErrorsGo: 'Go to the first field to fix',
    discountName: 'Discount',
    adjustmentName: 'Adjustment',
    unnamedLine: 'Unnamed line',
    sectionExtras: 'Tax, service, and tip',
    tax: 'Tax',
    taxIncluded: 'Prices include tax',
    taxIncludedHint: 'On: the item prices already contain the tax. We show it but do not add it.',
    taxModeOnTop: 'Tax is added on top of the item prices.',
    taxModeIncluded: 'The item prices already include the tax.',
    taxTable: 'Tax by code',
    taxTableSummary: (groups: number, ok: boolean) =>
      groups === 0
        ? 'none'
        : `${groups} ${groups === 1 ? 'code' : 'codes'}, ${ok ? 'all checks agree' : 'check this'}`,
    taxTableHint:
      'The tax of each code, as printed. A person who takes only items of a code with no tax pays no tax.',
    taxGroupCode: 'Code',
    taxGroupRate: 'Rate %',
    taxGroupTax: 'Tax',
    taxGroupNet: (net: string, lines: number) =>
      `${lines} ${lines === 1 ? 'line' : 'lines'}, ${net}`,
    taxGroupName: (code: string) => (code === '' ? 'new tax code' : `tax code ${code}`),
    taxGroupCodeFor: (n: number) => `Code of tax row ${n}`,
    taxGroupRateFor: (n: number) => `Rate of tax row ${n}`,
    taxGroupTaxFor: (n: number) => `Tax of tax row ${n}`,
    addTaxGroup: 'Add a tax code',
    deleteTaxGroup: (code: string) => `Remove ${code === '' ? 'tax code' : `tax code ${code}`}`,
    maxTaxGroups: 'This is the most tax codes a receipt can have.',
    taxGroupCodeInvalid: 'Code: use 1 to 4 letters or digits, and each code only once.',
    taxGroupRateInvalid: 'Rate: enter a percent such as 20 or 8.875, or leave it empty.',
    taxGroupTaxInvalid: 'Tax: enter the tax of this code, or its rate.',
    untypedTax: (amount: string) => `Tax with no code: ${amount}`,
    totalsHeading: 'What the receipt adds up to',
    totalsItems: (count: number) => `Items (${count})`,
    totalsCoupons: 'Coupons',
    totalsDiscount: 'Discount',
    totalsTaxOnTop: 'Tax added on top',
    totalsTaxIncluded: 'Tax inside the prices',
    totalsService: 'Service charge',
    totalsTip: 'Tip',
    totalsToPay: 'Total to pay',
    checksAgree: 'All checks agree: items, coupons, tax, and total.',
    checksOff: 'Not everything agrees yet. See what is off:',
    checkTaxDiffMore: (diff: string) => `The tax is ${diff} more than the tax codes add up to.`,
    checkTaxDiffLess: (diff: string) => `The tax is ${diff} less than the tax codes add up to.`,
    checkCount: (counted: number, printed: number) =>
      `The lines hold ${counted} items, the receipt says ${printed}.`,
    checkSavings: (counted: string, printed: string) =>
      `The coupons and discount add up to ${counted}, the receipt says ${printed} saved.`,
    checkOfCode: (code: string) => `Code ${code}.`,
    service: 'Service charge',
    tip: 'Tip',
    sectionTotal: 'Total check',
    total: 'Total on the receipt',
    totalHint: 'Leave empty when you do not know it.',
    linesSum: (amount: string) => `Lines, tax, service, and tip add up to ${amount}.`,
    totalMatch: (amount: string) => `The total ${amount} matches the lines.`,
    totalNone: 'No printed total to compare. We use the sum of the lines.',
    mismatchHigher: (diff: string) => `The receipt total is ${diff} more than the lines.`,
    mismatchLower: (diff: string) => `The receipt total is ${diff} less than the lines.`,
    fixAdjustment: 'Add an adjustment line',
    fixAdjustmentHint: 'One line with the difference. You assign it like any item.',
    fixUseSum: 'Use the sum of the lines',
    fixUseSumHint: 'Trust the lines. The printed total is set to their sum.',
    fixAdded: 'An adjustment line was added.',
    fixApplied: 'The total now matches the lines.',
    sectionExpense: 'Expense',
    description: 'Description',
    titleHint: 'For example: Dinner at Luigi',
    date: 'Date',
    category: 'Category',
    paidBy: 'Paid by',
    keepPhoto: 'Keep the photo with the expense',
    keepPhotoHint:
      'Off: the photo is thrown away. On: it uploads to the group like any expense photo.',
    save: 'Save and choose who had what',
    saving: 'Saving',
    saveHint: 'The expense counts in the balances after every line has a person.',
    fixErrors: 'Fix the fields marked above, then save.',
    saveFailed: 'We could not save the receipt. Your changes are still here. Try again.',
    needLines: 'Add at least one line with a price.',
    needPositive: 'The receipt must add up to more than 0.',
    discountTooBig: 'The discounts are more than the items. Lower the discount or add items.',
    tooManyLines: 'This receipt has more lines than the app can hold.',
    restored: 'This draft was kept for you after you left the screen.',
    errors: {
      priceEmpty: 'Price: enter a number above 0.',
      priceInvalid: 'Price: enter a number above 0.',
      priceRange: 'Price: this number is too big.',
      pricePrecision: (digits: number, currency: string) =>
        digits === 0
          ? `Price: ${currency} has no decimals.`
          : `Price: at most ${digits} decimals for ${currency}.`,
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
    discount: 'Discount',
    tax: 'Tax',
    service: 'Service charge',
    tip: 'Tip',
  },
};
