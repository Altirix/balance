import { z } from 'zod/mini';
import { AuthorKind, EventBody } from './envelope';
import { BatchId, EntityId, EventId, GroupId, MemberId } from './ids';
import { MAX_EXPORT_EVENTS, MAX_GROUP_NAME_LENGTH, MAX_MEMBERS_PER_GROUP } from './limits';
import { CurrencyCode, MinorAmount, Timestamp, TimeZone, label } from './primitives';

/** Value of `format` in every export file. */
export const EXPORT_FORMAT = 'balance-export';

/**
 * Version of the export file format (F13). Raise it when a field changes in a way that an
 * older reader cannot handle. A reader refuses a version it does not know, with a clear message.
 */
export const EXPORT_VERSION = 1;

/**
 * Smallest part of a file that tells a reader if it can read the rest: the format name and the
 * version. A file with another format or a newer version is refused before the full parse.
 */
export const ExportHeader = z.object({
  format: z.literal(EXPORT_FORMAT),
  version: z.int().check(z.gte(1)),
});
export type ExportHeader = z.infer<typeof ExportHeader>;

/**
 * Envelope fields of one exported event. The group is named once at the top of the file. The
 * server fields (`seq`, `entity_version`, `conflict`, `server_ts`) and the `device_id` are not
 * exported: the server sets the first four again at import, and a device ID tells nothing the
 * group needs. A key that is not listed here is dropped when the file is read.
 */
export const ExportEnvelope = z.object({
  id: EventId,
  entity_id: EntityId,
  base_version: z.int().check(z.gte(0)),
  author_kind: AuthorKind,
  author_member_id: z.nullable(MemberId),
  batch_id: z.nullable(BatchId),
  client_ts: Timestamp,
  schema_version: z.int().check(z.gte(1)),
});

/**
 * One exported event: the envelope above and the event body (`type`, `entity_type`, `payload`).
 * A member author needs a member ID. A system author (the recurring bill worker, D29) has none.
 */
export const ExportEvent = z.intersection(ExportEnvelope, EventBody).check(
  z.superRefine((e, ctx) => {
    if ((e.author_kind === 'member') === (e.author_member_id === null)) {
      ctx.addIssue({
        code: 'custom',
        message: 'A member author has a member ID and a system author has none',
        path: ['author_member_id'],
      });
    }
    if (e.type.endsWith('.created') && e.base_version !== 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'Create events have base_version 0',
        path: ['base_version'],
      });
    }
  }),
);
export type ExportEvent = z.infer<typeof ExportEvent>;

/** Balance of one member in group base currency minor units, as the app showed it at export. */
export const ExportBalance = z.strictObject({
  member_id: MemberId,
  amount: MinorAmount,
});
export type ExportBalance = z.infer<typeof ExportBalance>;

/**
 * JSON export of one group (F13-A3): metadata and the full event log, oldest first.
 * It holds no group token, no PIN or PIN grant, and no device ID: the top level is strict, so a
 * file with any other key is refused, and the builder never writes one.
 *
 * - `attachments.mode` is `metadata`: the log keeps the `attachment.added` events, but the image
 *   files are not part of the file. A re-import skips attachment events.
 * - `balances` is a check value: the import replays the log and refuses the file when its own
 *   balances differ from these.
 */
export const ExportFile = z.strictObject({
  format: z.literal(EXPORT_FORMAT),
  version: z.literal(EXPORT_VERSION),
  exported_at: Timestamp,
  group: z.strictObject({
    id: GroupId,
    name: label(MAX_GROUP_NAME_LENGTH),
    base_currency: CurrencyCode,
    time_zone: TimeZone,
  }),
  attachments: z.strictObject({
    mode: z.literal('metadata'),
    count: z.int().check(z.gte(0), z.lte(MAX_EXPORT_EVENTS)),
  }),
  balances: z.array(ExportBalance).check(z.maxLength(MAX_MEMBERS_PER_GROUP, { abort: true })),
  events: z
    .array(ExportEvent)
    .check(z.minLength(2), z.maxLength(MAX_EXPORT_EVENTS, { abort: true })),
});
export type ExportFile = z.infer<typeof ExportFile>;
