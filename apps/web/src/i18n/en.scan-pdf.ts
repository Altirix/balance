/**
 * Strings of PDF receipts and long screenshots in the scan (F14). Merged into `en.scan` as `pdf`;
 * the failure messages are spread into `scan.failure`.
 */
export const pdf = {
  /** The file input of the capture screen. */
  choose: 'Photo or PDF',
  chooseHint: "Got the receipt as a PDF from the shop's app? Pick the file.",
  /** The summary above the review of a PDF. */
  summary: (pages: number, items: number) =>
    `PDF, ${pages} ${pages === 1 ? 'page' : 'pages'}, ${items} ${items === 1 ? 'item' : 'items'}`,
  ownText: "Read from the PDF's own text",
  ownTextHint: 'The lines are exact. Still check them against the receipt.',
  pictured: (page: number) =>
    `This page was a picture, so it was read like a photo (page ${page}).`,
  image:
    'This PDF holds one long picture of the receipt, so it was read like a photo. Check the items.',
  screenshot: (strips: number) =>
    `A long screenshot, read in ${strips} parts. Check the items where the parts meet.`,
  screenshotSummary: (items: number) => `Screenshot, ${items} ${items === 1 ? 'item' : 'items'}`,
  failure: {
    pdf_too_large: {
      title: 'The PDF is too big',
      body: 'This PDF is over 10 MB. Save the receipt as a smaller PDF or take a photo of it, or enter the items by hand.',
    },
    pdf_too_many_pages: {
      title: 'The PDF has too many pages',
      body: 'A receipt PDF can have up to 12 pages. Save only the receipt pages, or enter the items by hand.',
    },
    pdf_locked: {
      title: 'The PDF is locked',
      body: 'This PDF needs a password or is encrypted, so we cannot read it. Save it again without a password, or enter the items by hand.',
    },
    pdf_damaged: {
      title: 'We cannot open this PDF',
      body: 'The file is damaged or is not a PDF. Download it again from the shop, or enter the items by hand.',
    },
    pdf_empty: {
      title: 'We found nothing to read in the PDF',
      body: 'The PDF has no text and no picture of a receipt. Try another file, or enter the items by hand.',
    },
    pdf_mixed: {
      title: 'Pick a PDF or photos',
      body: 'A scan reads one PDF, or photos, but not both at once. Try again with the PDF on its own, or only the photos.',
    },
  },
} as const;
