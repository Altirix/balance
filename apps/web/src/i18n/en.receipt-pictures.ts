/** Strings of the receipt pictures: the viewer, the peek of a line, and the keep choices. */
export const pictures = {
  peek: {
    handle: 'Show where this line was read',
    alt: 'Where this line was read on the receipt',
    loading: 'Loading the receipt picture',
    unavailable: 'The receipt picture is not available.',
  },
  viewer: {
    open: 'See what the reader sees',
    openSent: 'See what will be sent',
    counter: (n: number, total: number) => `Photo ${n} of ${total}`,
    modes: 'View',
    original: 'Original',
    processed: 'Processed',
    sent: 'Sent',
    joined: 'Joined',
    loading: 'Preparing the picture',
    noPicture: 'This picture cannot be shown on this device.',
    joinedNone: 'No processed picture to join yet.',
    originalAlt: (n: number) => `Original photo ${n}`,
    processedAlt: (n: number) => `Processed picture ${n}, as the reader reads it`,
    sentAlt: (n: number) => `Photo ${n} as it will be sent`,
    joinedAlt: 'All processed pictures joined in receipt order',
    outlineNote: 'The line around the paper shows where the reader found its edges.',
    sentNote:
      'This is the photo as it leaves the device: turned upright, made smaller, with all photo data such as place and time taken out.',
    linesNote: 'Tap a boxed line to find it in the list.',
    lineButton: (name: string) => `Go to ${name} in the list`,
    steps: {
      grey: 'made grey',
      grey_balanced: 'made grey',
      pen_removed: 'pen marks removed',
      paper_straightened: 'paper flattened and straightened',
      paper_cropped: 'paper cut out',
      shade_evened: 'shadows evened',
      contrast: 'contrast raised',
      rows_levelled: 'rows levelled',
      threshold: 'turned black and white',
      scaled: 'made larger',
      digital: 'a screenshot or PDF picture, so no paper to find',
      pdf_rendered: 'drawn from the PDF',
    } as Record<string, string>,
    stepsLabel: (steps: string) => `Steps: ${steps}.`,
  },
  keep: {
    pictureHint:
      'Uploaded to the server with the expense, so the group can see where each line came from.',
    whole: 'Keep the whole redacted receipt',
    wholeHint: 'Off leaves out the payment slip under the totals (card digits, member numbers).',
    wholeNoTotals: 'No totals were found, so the whole receipt is kept.',
    originals: 'Keep the original receipt',
    originalsHint: 'The photos as you took them.',
    partial: (kept: number, needed: number) =>
      `This receipt needs ${needed} pictures, and an expense holds ${kept}. Only the first ${kept} are kept. Lines further down will have no peek.`,
    originalsLeft: (count: number, max: number) =>
      `With the receipt that is ${count} pictures, and an expense holds ${max}. Only the receipt is kept, not the original photos.`,
  },
  detail: {
    view: 'See the receipt picture',
  },
};
