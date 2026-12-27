import { z } from 'zod/mini';
import { hasForbiddenChars } from './text';
import {
  MAX_ITEM_LABEL_LENGTH,
  MAX_SCAN_IMAGE_BYTES,
  MAX_SCAN_TOTAL_IMAGE_BYTES,
  SCAN_JOB_ID_LENGTH,
  SCAN_MAX_PHOTOS,
  MAX_RECEIPT_TAX_GROUPS,
  SCAN_MAX_AMOUNT_TEXT_LENGTH,
  SCAN_MAX_ITEM_COUNT,
  SCAN_MAX_ITEM_OCR_LINES,
  SCAN_MAX_ITEMS,
  SCAN_MAX_MODEL_CODE_LENGTH,
  SCAN_MAX_MODEL_ITEMS,
  SCAN_MAX_MODEL_TAX_ROWS,
  SCAN_MAX_MODEL_TEXT_LENGTH,
  SCAN_MAX_QUANTITY,
  SCAN_MAX_WARNINGS,
  SCAN_OCR_MAX_LINES,
  SCAN_TEXT_MAX_LINE_LENGTH,
} from './limits';
import {
  CurrencyCode,
  ItemLabel,
  MinorAmount,
  NonNegativeMinorAmount,
  PositiveMinorAmount,
  TaxCode,
  TaxRatePercent,
} from './primitives';

/*
 * Receipt scan (D20). Two shapes live here.
 *
 * 1. `ScanModelOutput`: what the local vision model must return. It is hostile text: the receipt
 *    can carry prompt injection. It is validated strictly and only ever becomes a draft.
 * 2. `ScanDraft` and the job responses: what the API returns to the app. Amounts are integer
 *    minor units. The draft is not an event. The user reviews and edits it before any save.
 */

/** Image types that the scan accepts, checked by magic bytes (the header is not trusted). */
export const SCAN_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
/** Accepted image type. */
export type ScanImageMime = (typeof SCAN_IMAGE_MIME_TYPES)[number];

/** Error code (413): the image is over `scan.maxImageBytes`. */
export const SCAN_IMAGE_TOO_LARGE_CODE = 'scan_image_too_large';
/** Error code (422): the file is not a well formed image of the declared type, or has metadata. */
export const SCAN_IMAGE_INVALID_CODE = 'scan_image_invalid';
/** Error code (422): a side or the pixel count of the image is over the limit, or zero. */
export const SCAN_IMAGE_DIMENSIONS_CODE = 'scan_image_dimensions';
/** Error code (408): the image did not arrive before the body deadline. */
export const SCAN_IMAGE_TIMEOUT_CODE = 'scan_image_timeout';
/** Error code (429, with `Retry-After`): the group used its scans of the day. */
export const SCAN_QUOTA_CODE = 'scan_quota_exceeded';
/** Error code (503, with `Retry-After`): the scan queue is full. Try again later. */
export const SCAN_BUSY_CODE = 'scan_busy';
/**
 * Error code (422): the upload holds more photos than the active scan provider takes in one job
 * (`max_photos` of `GET /v1/scan/status`). A form with no photo is
 * `scan_image_invalid`.
 */
export const SCAN_TOO_MANY_PHOTOS_CODE = 'scan_too_many_photos';

/**
 * Who reads the photo on the server: the id of a provider of the API's registry
 * (`apps/api/src/scan/providers.ts`), such as `anthropic` for the hosted Claude API. Lower case
 * letters, digits and dashes.
 */
export const ScanProviderId = z.string().check(z.regex(/^[a-z][a-z0-9-]{0,31}$/));
export type ScanProviderId = z.infer<typeof ScanProviderId>;

/** Most characters of `sent_to` of the scan status. */
export const SCAN_SENT_TO_MAX_LENGTH = 60;
/** Words that name where the photos go: one line, no control or invisible characters. */
export const ScanSentTo = z.string().check(
  z.minLength(1),
  z.maxLength(SCAN_SENT_TO_MAX_LENGTH),
  z.refine((t) => !hasForbiddenChars(t, false), 'Control or invisible characters'),
);

/**
 * Body type of a scan upload with several photos of one receipt: `multipart/form-data` with one
 * file part named `SCAN_PHOTO_FIELD` for each photo, in order from the top of the receipt. Each
 * part has its own `Content-Type` (one of `SCAN_IMAGE_MIME_TYPES`). A single photo may still be
 * sent as the raw body with its image type, as before.
 */
export const SCAN_MULTIPART_TYPE = 'multipart/form-data';
/** Name of each photo part of a multipart scan upload. */
export const SCAN_PHOTO_FIELD = 'photo';
/**
 * Name of the optional OCR part of a multipart scan upload: after the photos, a text part with the
 * JSON of `ScanOcrLines`. An older server refuses an unknown part, so the app sends it only to a
 * server whose status says `reads_ocr`.
 */
export const SCAN_OCR_FIELD = 'ocr';

/**
 * The OCR lines of the device reading of the photos, in order, numbered by their index. They are
 * as untrusted as the photos: text of the receipt, never an instruction.
 */
export const ScanOcrLines = z
  .array(z.string().check(z.maxLength(SCAN_TEXT_MAX_LINE_LENGTH, { abort: true })))
  .check(z.minLength(1), z.maxLength(SCAN_OCR_MAX_LINES, { abort: true }));
export type ScanOcrLines = z.infer<typeof ScanOcrLines>;

/** The OCR line numbers of one item: indexes into `ScanOcrLines`. */
const OcrLineNumbers = z
  .array(z.int().check(z.gte(0), z.lt(SCAN_OCR_MAX_LINES)))
  .check(z.maxLength(SCAN_MAX_ITEM_OCR_LINES, { abort: true }));

/** Header text of the amount and quantity fields of the model output. */
const amountText = z.string().check(z.maxLength(SCAN_MAX_AMOUNT_TEXT_LENGTH, { abort: true }));

/**
 * An amount in the model output: decimal text such as `12.50` (the prompt asks for text), or a
 * JSON number from a model that ignored the prompt. A number is turned back into its text before
 * it is read, so no money maths ever runs on a float.
 */
const Amount = z.union([amountText, z.number()]);

/** One receipt line as the model returns it. Strict: an extra key is a bad output. */
export const ScanModelItem = z.strictObject({
  name: z.string().check(z.maxLength(SCAN_MAX_MODEL_TEXT_LENGTH, { abort: true })),
  quantity: z.nullish(z.union([z.string().check(z.maxLength(16, { abort: true })), z.number()])),
  /** Price of one unit, as text. */
  unit_price: z.nullish(Amount),
  /** Price of the whole line (quantity times unit), as text. A coupon line is negative. */
  line_price: z.nullish(Amount),
  /** The tax or VAT code letter printed on the line, such as `A` or `Z`. Null when none. */
  tax_code: z.nullish(z.string().check(z.maxLength(SCAN_MAX_MODEL_CODE_LENGTH, { abort: true }))),
  /** With OCR lines sent: the numbers of the OCR lines this item was printed on. */
  lines: z.nullish(OcrLineNumbers),
});
export type ScanModelItem = z.infer<typeof ScanModelItem>;

/** One row of the tax or VAT summary printed at the end of a receipt, as the model returns it. */
export const ScanModelTaxRow = z.strictObject({
  code: z.nullish(z.string().check(z.maxLength(SCAN_MAX_MODEL_CODE_LENGTH, { abort: true }))),
  /** Percent, such as `20` or `20.00%`. */
  rate: z.nullish(
    z.union([
      z.string().check(z.maxLength(SCAN_MAX_MODEL_CODE_LENGTH, { abort: true })),
      z.number(),
    ]),
  ),
  /** Amount before tax of the lines with this code. */
  net: z.nullish(Amount),
  /** Tax of the lines with this code. */
  tax: z.nullish(Amount),
  /** Amount with tax of the lines with this code. */
  gross: z.nullish(Amount),
});
export type ScanModelTaxRow = z.infer<typeof ScanModelTaxRow>;

/**
 * The whole answer of the model. Every amount is optional or null: the model must not guess.
 * `discount` is the sum of all discounts, as a positive amount. `tip` holds a tip or a service
 * charge.
 */
export const ScanModelOutput = z.strictObject({
  currency: z.nullish(z.string().check(z.maxLength(SCAN_MAX_MODEL_TEXT_LENGTH, { abort: true }))),
  items: z.array(ScanModelItem).check(z.maxLength(SCAN_MAX_MODEL_ITEMS, { abort: true })),
  tax: z.nullish(Amount),
  /** Service charge printed on the receipt, apart from a tip. */
  service: z.nullish(Amount),
  tip: z.nullish(Amount),
  discount: z.nullish(Amount),
  total: z.nullish(Amount),
  /** True when the item prices already contain the tax. Null or absent when the receipt does not say. */
  tax_included: z.nullish(z.boolean()),
  /** The VAT or tax summary rows, one for each code. Null or absent when none is printed. */
  tax_summary: z.nullish(
    z.array(ScanModelTaxRow).check(z.maxLength(SCAN_MAX_MODEL_TAX_ROWS, { abort: true })),
  ),
  /** Printed number of items sold, such as "Total number of items sold = 45". */
  item_count: z.nullish(z.union([z.string().check(z.maxLength(16, { abort: true })), z.number()])),
  /** Printed total of savings or coupons, as a positive amount. */
  savings: z.nullish(Amount),
});
export type ScanModelOutput = z.infer<typeof ScanModelOutput>;

/**
 * JSON Schema of `ScanModelOutput`, for the structured output of a provider that supports it. Built
 * from the Zod schema, so the two cannot drift.
 */
export const scanModelJsonSchema = () => jsonSchemaOf(ScanModelOutput);
export const scanNamesJsonSchema = () => jsonSchemaOf(ScanNamesModelOutput);

function jsonSchemaOf(output: z.ZodMiniType): Record<string, unknown> {
  const schema: Record<string, unknown> = { ...z.toJSONSchema(output, { io: 'input' }) };
  delete schema.$schema;
  return schema;
}

/*
 * Readable names for printed ones (`POST /v1/groups/{id}/scan/names`): text only, no photo. The
 * names are as untrusted as a photo, and so is what the model writes.
 */

/** The printed names of receipt lines that the app could not read, each once. */
export const ScanNamesRequest = z.strictObject({
  names: z.array(ItemLabel).check(z.minLength(1), z.maxLength(SCAN_MAX_ITEMS, { abort: true })),
});
export type ScanNamesRequest = z.infer<typeof ScanNamesRequest>;

/** A readable name for each name of the request, in order; null when the model was not sure. */
export const ScanNamesResponse = z.strictObject({
  names: z.array(z.nullable(ItemLabel)).check(z.maxLength(SCAN_MAX_ITEMS, { abort: true })),
});
export type ScanNamesResponse = z.infer<typeof ScanNamesResponse>;

/** What the model writes: `line` is the place of the name in the list it was given, from 0. */
export const ScanNamesModelOutput = z.strictObject({
  names: z
    .array(
      z.strictObject({
        line: z.int().check(z.gte(0), z.lt(SCAN_MAX_ITEMS)),
        name: z.nullable(
          z.string().check(z.maxLength(SCAN_MAX_MODEL_TEXT_LENGTH, { abort: true })),
        ),
      }),
    )
    .check(z.maxLength(SCAN_MAX_ITEMS, { abort: true })),
});

/** One line of the draft. `line_minor` is the amount to split. */
export const ScanDraftItem = z.strictObject({
  /** Cleaned name. Empty when the model gave none (warning `item_name_missing`). */
  name: z.string().check(z.maxLength(MAX_ITEM_LABEL_LENGTH, { abort: true })),
  /** Whole number from 1. */
  quantity: z.int().check(z.gte(1), z.lte(SCAN_MAX_QUANTITY)),
  /** Price of one unit in minor units, or null when the receipt had none or it does not fit. */
  unit_minor: z.nullable(MinorAmount),
  /**
   * Price of the whole line in minor units, as printed (the list price). Never negative. The
   * amount to split is `line_minor - (coupon_minor ?? 0)`.
   */
  line_minor: NonNegativeMinorAmount,
  /** Tax code printed on the line (`A`, `Z`, `T`). Absent when none could be read. */
  tax_code: z.optional(TaxCode),
  /** Coupons printed right under this line (a negative line), as a positive amount. */
  coupon_minor: z.optional(PositiveMinorAmount),
});
export type ScanDraftItem = z.infer<typeof ScanDraftItem>;

/**
 * One row of the printed tax summary: a code with its rate, and the net and tax amounts as
 * printed. Each value may be missing, but a row has a rate or a tax amount. With `tax_included`,
 * the lines of the code sum to `net_minor + tax_minor`; else they sum to `net_minor`.
 */
export const ScanDraftTaxGroup = z
  .strictObject({
    code: TaxCode,
    rate: z.optional(TaxRatePercent),
    net_minor: z.optional(NonNegativeMinorAmount),
    tax_minor: z.optional(NonNegativeMinorAmount),
  })
  .check(z.refine((g) => g.rate !== undefined || g.tax_minor !== undefined, 'Rate or tax needed'));
export type ScanDraftTaxGroup = z.infer<typeof ScanDraftTaxGroup>;

/**
 * The draft that the API returns. All amounts are integer minor units of `currency`. Tax, tip,
 * and discount are 0 when the receipt has none. `total_minor` is null when it could not be read.
 * `service_minor` is a service charge and `tip_minor` a tip (absent service is 0). `tax_included`
 * is true when the item prices already contain the tax, false when the tax is added on top, and
 * absent when it could not be told (warning `tax_included_unknown`). `discount_minor` is positive
 * and is a reduction. The names match `ReceiptScanInput` of core. Optional tax data (04 section
 * 3.11): `tax_code` and `coupon_minor` on items, `tax_groups`, `item_count`, `savings_minor`.
 */
export const ScanDraft = z.strictObject({
  currency: CurrencyCode,
  items: z.array(ScanDraftItem).check(z.maxLength(SCAN_MAX_ITEMS, { abort: true })),
  tax_minor: NonNegativeMinorAmount,
  tax_included: z.optional(z.boolean()),
  service_minor: z.optional(NonNegativeMinorAmount),
  tip_minor: NonNegativeMinorAmount,
  discount_minor: NonNegativeMinorAmount,
  total_minor: z.nullable(NonNegativeMinorAmount),
  /** The printed tax summary, one row for each code. Absent when none was read. */
  tax_groups: z.optional(
    z.array(ScanDraftTaxGroup).check(
      z.maxLength(MAX_RECEIPT_TAX_GROUPS, { abort: true }),
      z.refine((gs) => new Set(gs.map((g) => g.code)).size === gs.length, 'Duplicate tax code'),
    ),
  ),
  /** Printed number of items, for a check against the sum of quantities. */
  item_count: z.optional(z.int().check(z.gte(0), z.lte(SCAN_MAX_ITEM_COUNT))),
  /** Printed savings (coupons and discounts), positive, for a check. */
  savings_minor: z.optional(NonNegativeMinorAmount),
});
export type ScanDraft = z.infer<typeof ScanDraft>;

/**
 * A scan line at or above this many times the median price of the other lines of the draft gets
 * the warning `item_amount_outlier` (M5 review, U11). A fixed rule of the readers, not a limit.
 */
export const SCAN_OUTLIER_FACTOR = 100;

/** Codes of the warnings that come with a draft. The app shows a fixed text for each. */
export const ScanWarningCode = z.enum([
  /**
   * Items plus tax and tip minus discount differ from the total. Has `difference_minor` when the
   * difference fits the money range.
   */
  'total_mismatch',
  'total_missing',
  'no_items',
  /** More items than `SCAN_MAX_ITEMS`: the rest were dropped. */
  'items_truncated',
  /** The item at `index` has no usable price and was dropped. */
  'item_price_invalid',
  'item_name_missing',
  /** The item at `index` had a negative price and became part of the discount. */
  'item_negative_as_discount',
  'quantity_not_whole',
  /** Tax, tip, discount, or total could not be read as an amount. Has `field`. */
  'amount_invalid',
  /** The receipt currency differs from the group currency. */
  'currency_differs',
  /** The model gave no usable currency, so the group currency is used. */
  'currency_unknown',
  /** Tax was printed but the receipt and the sums do not tell whether prices include it. */
  'tax_included_unknown',
  /**
   * The item at `index` costs at least `SCAN_OUTLIER_FACTOR` times the middle price of the other
   * lines (M5 security review, U11). A wrong or hostile amount can come with a total that
   * matches it, so the sum check alone does not catch it. Only a hint: the review stays the control.
   */
  'item_amount_outlier',
  /** The item at `index` has a tax code that no tax group names. It is split as untyped. */
  'tax_code_unknown',
  /** The tax group amounts do not sum to the tax. Has `difference_minor` (tax minus the sum). */
  'tax_groups_mismatch',
  /** The tax of group `tax_code` differs from rate times net by more than rounding. */
  'tax_rate_mismatch',
  /** The lines of group `tax_code` do not sum to its printed net (plus tax when included). */
  'tax_group_net_mismatch',
  /** Group `tax_code` has tax but no line with that code. Its tax is split as untyped. */
  'tax_group_empty',
  /** The item at `index` had no readable tax code. The code was told from the tax summary. */
  'tax_code_inferred',
  /** The total read was the total before tax. The draft uses that total plus the tax. */
  'total_excludes_tax',
  /** The sum of quantities differs from the printed item count. */
  'item_count_mismatch',
  /** Coupons plus discount differ from the printed savings. Has `difference_minor`. */
  'savings_mismatch',
]);
export type ScanWarningCode = z.infer<typeof ScanWarningCode>;

/** One warning. `index` is the item index when the warning is about one item. */
export const ScanWarning = z.strictObject({
  code: ScanWarningCode,
  index: z.optional(z.int().check(z.gte(0), z.lte(SCAN_MAX_MODEL_ITEMS))),
  /**
   * `total_minor` minus the sum of the draft, for `total_mismatch`. Absent when it does not fit
   * the money range.
   */
  difference_minor: z.optional(MinorAmount),
  /** Which field for `amount_invalid`. */
  field: z.optional(z.enum(['tax', 'service', 'tip', 'discount', 'total'])),
  /** The tax group for the tax warnings. */
  tax_code: z.optional(TaxCode),
});
export type ScanWarning = z.infer<typeof ScanWarning>;

/** Job IDs are 16 random bytes in base64url. */
export const ScanJobId = z
  .string()
  .check(
    z.length(SCAN_JOB_ID_LENGTH, { abort: true }),
    z.regex(/^[A-Za-z0-9_-]+$/, 'Expected a scan job ID'),
  );

/** Why a job failed. A code only: no detail from the provider or the model reaches the client. */
export const ScanFailureReason = z.enum([
  /** The provider could not be reached. */
  'runtime_unavailable',
  /** The provider answered with an error status. */
  'runtime_error',
  /** The job ran past `SCAN_TIMEOUT_SECONDS`. */
  'timeout',
  /** The answer was not JSON, or not the expected shape. */
  'bad_output',
  /** The answer was longer than the response cap. */
  'response_too_large',
  /** The API failed on its own. */
  'internal',
]);
export type ScanFailureReason = z.infer<typeof ScanFailureReason>;

/** Response (202) of `POST /v1/groups/{id}/scan`. */
export const ScanJobCreatedResponse = z.strictObject({
  job_id: ScanJobId,
  status: z.literal('queued'),
});
export type ScanJobCreatedResponse = z.infer<typeof ScanJobCreatedResponse>;

/**
 * Response of `GET /v1/groups/{id}/scan/{jobId}`. A `done` or `failed` job answers once: the job
 * is deleted by the first read, so the next read gets 404.
 */
export const ScanJobResponse = z.discriminatedUnion('status', [
  z.strictObject({ job_id: ScanJobId, status: z.literal('queued') }),
  z.strictObject({ job_id: ScanJobId, status: z.literal('running') }),
  z.strictObject({
    job_id: ScanJobId,
    status: z.literal('done'),
    draft: ScanDraft,
    warnings: z.array(ScanWarning).check(z.maxLength(SCAN_MAX_WARNINGS, { abort: true })),
    /**
     * With OCR lines sent: for each draft item, the OCR line numbers it came from (empty when the
     * model named none). Absent when no OCR lines were sent, or from an older server.
     */
    item_lines: z.optional(
      z.array(OcrLineNumbers).check(z.maxLength(SCAN_MAX_ITEMS, { abort: true })),
    ),
  }),
  z.strictObject({
    job_id: ScanJobId,
    status: z.literal('failed'),
    reason: ScanFailureReason,
  }),
]);
export type ScanJobResponse = z.infer<typeof ScanJobResponse>;

/**
 * Response of `GET /v1/scan/status`: whether this server scans, so the app can hide the button.
 * No auth. It holds no secret: only the on or off state and the public limits.
 */
export const ScanStatusResponse = z.discriminatedUnion('enabled', [
  z.strictObject({ enabled: z.literal(false) }),
  z.strictObject({
    enabled: z.literal(true),
    max_image_bytes: z.int().check(z.gte(1), z.lte(MAX_SCAN_IMAGE_BYTES)),
    max_image_side: z.int().check(z.gte(1)),
    scans_per_group_per_day: z.int().check(z.gte(1)),
    /** Who reads the photo. Absent from an older server: the server itself. */
    provider: z.optional(ScanProviderId),
    /**
     * Where the server sends the photos on to, in words the app shows members before they send,
     * such as "Anthropic's Claude API". Absent: the server reads them itself, or an older server
     * (then `provider` `anthropic` still means the Claude API).
     */
    sent_to: z.optional(ScanSentTo),
    /** Most photos in one job. Absent from an older server: 1. */
    max_photos: z.optional(z.int().check(z.gte(1), z.lte(SCAN_MAX_PHOTOS))),
    /** Most bytes of all photos of one job. Absent from an older server: `max_image_bytes`. */
    max_total_image_bytes: z.optional(z.int().check(z.gte(1), z.lte(MAX_SCAN_TOTAL_IMAGE_BYTES))),
    /** True when the server takes the OCR part (`SCAN_OCR_FIELD`). Absent from an older server. */
    reads_ocr: z.optional(z.boolean()),
  }),
]);
export type ScanStatusResponse = z.infer<typeof ScanStatusResponse>;
