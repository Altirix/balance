import type { AttachmentAddedPayload } from '@balance/schema';
import type { AttachmentRow, BlobRow } from '../../db/schema';

/**
 * Local state of one photo (docs/02 section 6b).
 * - `draft`: picked in a form that is not saved yet. It does not upload.
 * - `queued`: waits for the upload (offline, a retry delay, or its turn).
 * - `uploading`: the PUT is in flight.
 * - `uploaded`: the server holds the file and `attachment.added` is queued or stored.
 * - `failed`: the server refused it for good; the member can retry or remove it.
 * - `remote`: a photo of another device, fetched on demand.
 */
export type PhotoState = 'draft' | 'queued' | 'uploading' | 'uploaded' | 'failed' | 'remote';

/** Why an upload failed for good. The screen maps it to a message. */
export type PhotoFailure =
  'quota' | 'too_large' | 'unsupported' | 'invalid' | 'conflict' | 'rejected' | 'missing_file';

/** Why a queued photo still waits, when it is not only offline. */
export type PhotoNotice = 'instance_full';

/** What `AttachmentRow.data` holds. */
export interface PhotoMeta extends Omit<AttachmentAddedPayload, 'owner_id'> {
  /** ID of the `attachment.added` event, made when the photo is picked, so a retry is the same event. */
  event_id: string;
  author_member_id: string;
  /** Upload tries so far, for the backoff. */
  attempts: number;
  /** Epoch ms before which the queue does not try again, or null. */
  retry_at: number | null;
  failure: PhotoFailure | null;
  notice: PhotoNotice | null;
  /** Epoch ms of the pick, for order and for the age of a draft. */
  created_at: number;
  /** Epoch ms of the last time the member saw the photo, for the cache. */
  viewed_at: number;
}

/** A photo row with its typed data. */
export interface PhotoRow extends Omit<AttachmentRow, 'state' | 'data'> {
  state: PhotoState;
  data: PhotoMeta;
}

/** A file row with its typed state. */
export type PhotoBlobState = 'queued' | 'uploaded' | 'remote';
export type PhotoBlobRow = Omit<BlobRow, 'state'> & { state: PhotoBlobState };

const STATES: ReadonlySet<string> = new Set([
  'draft',
  'queued',
  'uploading',
  'uploaded',
  'failed',
  'remote',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** The typed row, or null for a row that is not one of ours (an old or broken row). */
export function asPhotoRow(row: AttachmentRow | undefined): PhotoRow | null {
  if (row === undefined || !STATES.has(row.state) || !isRecord(row.data)) return null;
  const d = row.data;
  if (typeof d.event_id !== 'string' || typeof d.sha256 !== 'string') return null;
  return row as PhotoRow;
}
