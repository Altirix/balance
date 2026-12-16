import type { ProjectionState } from '@balance/core';
import type { RemotePhoto } from '../../features/attachments/fetch';
import { imageErrorMessage } from '../../features/attachments/image';
import type { PhotoFailure, PhotoRow, PhotoState } from '../../features/attachments/types';
import { t } from '../../i18n';

/** One photo to show: its facts, where the file is, and the upload state when it is ours. */
export interface Item {
  photo: RemotePhoto;
  /** Local state, or null for a photo that only the log knows. */
  local: PhotoState | null;
  failure: PhotoFailure | null;
  notice: PhotoRow['data']['notice'];
  /** Projection record, null while the event is not queued. */
  version: number | null;
}

export function canFetch(item: Item): boolean {
  return item.local === null || item.local === 'remote' || item.local === 'uploaded';
}

/**
 * The photos of one owner: those the log knows, with their local state, then local photos the
 * log does not know yet, oldest first.
 */
export function photoItems(
  rows: readonly PhotoRow[],
  attachments: ProjectionState['attachments'],
  ownerId: string,
  groupId: string,
): Item[] {
  const local = new Map(rows.map((r) => [r.id, r]));
  const out: Item[] = [];
  for (const record of Object.values(attachments)) {
    if (record.removed || record.data.owner_id !== ownerId) continue;
    const row = local.get(record.id);
    out.push({
      photo: { id: record.id, groupId, ownerId, data: record.data },
      local: row?.state ?? null,
      failure: null,
      notice: null,
      version: record.version,
    });
  }
  const known = new Set(out.map((i) => i.photo.id));
  const pending = rows
    .filter((r) => !known.has(r.id) && r.state !== 'remote' && r.state !== 'uploaded')
    .sort((x, y) => x.data.created_at - y.data.created_at);
  for (const r of pending) {
    out.push({
      photo: {
        id: r.id,
        groupId,
        ownerId,
        data: {
          owner_type: r.data.owner_type,
          owner_id: ownerId,
          mime: r.data.mime,
          bytes: r.data.bytes,
          width: r.data.width,
          height: r.data.height,
          sha256: r.data.sha256,
        },
      },
      local: r.state,
      failure: r.data.failure,
      notice: r.data.notice,
      version: null,
    });
  }
  return out;
}

/** Why a photo could not be added. */
export function addFailureText(error: unknown): string {
  if (error instanceof Error && error.message === 'Unknown group') {
    return t.attachments.section.saveFailed;
  }
  return imageErrorMessage(error);
}
