import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { ProjectionState } from '@balance/core';
import type { AttachmentAddedPayload } from '@balance/schema';
import { getDb } from '../../db/schema';
import { t } from '../../i18n';
import { MAX_PHOTOS_PER_OWNER } from '../../features/attachments/constants';
import { imageErrorMessage } from '../../features/attachments/image';
import {
  addPhoto,
  discardDrafts,
  photoRowsOf,
  removePhoto,
  retryPhoto,
} from '../../features/attachments/local';
import { kickUploads } from '../../features/attachments/queue';
import type { RemotePhoto } from '../../features/attachments/fetch';
import type { PhotoFailure, PhotoRow, PhotoState } from '../../features/attachments/types';
import { DemoRefusal, useIsDemoGroup } from '../../features/demo';
import { Notice } from '../expenses/fields';
import { PhotoViewer } from './PhotoViewer';
import { usePhotoFile } from './usePhotoFile';
import '../../styles/attachments.css';

const a = t.attachments;

interface Props {
  groupId: string;
  memberId: string;
  state: ProjectionState;
  ownerType: AttachmentAddedPayload['owner_type'];
  ownerId: string;
  /**
   * The owner is not saved yet (a new expense form): photos wait as drafts and the parent calls
   * `releasePhotos` after it saves. Drafts that are left unsaved are dropped when this unmounts.
   */
  draft?: boolean;
  /** Show the photos only: no add, no remove. */
  readOnly?: boolean;
}

/** One photo to show: its facts, where the file is, and the upload state when it is ours. */
interface Item {
  photo: RemotePhoto;
  /** Local state, or null for a photo that only the log knows. */
  local: PhotoState | null;
  failure: PhotoFailure | null;
  notice: PhotoRow['data']['notice'];
  /** Projection record, null while the event is not queued. */
  version: number | null;
}

function canFetch(item: Item): boolean {
  return item.local === null || item.local === 'remote' || item.local === 'uploaded';
}

function hasTouch(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
}

/**
 * The photos of one expense or settlement: thumbnails, states, view, remove (x, "Remove photo N",
 * then a confirm), and a greyed "+" tile last in the row that adds a photo.
 */
export function PhotoSection(props: Props) {
  const { groupId, memberId, state, ownerType, ownerId, draft = false } = props;
  // The public demo group takes no uploads (D36): its photos are shown only, with the reason.
  const demo = useIsDemoGroup();
  const readOnly = (props.readOnly ?? false) || demo;
  const db = getDb();
  const pick = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [removeFailed, setRemoveFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const rows = useLiveQuery(() => photoRowsOf(db, ownerId), [db, ownerId], []);

  // A form that is left without saving drops its draft photos. Saved photos are `queued` by then.
  useEffect(() => {
    if (!draft) return;
    return () => {
      void discardDrafts(db, ownerId).catch(() => undefined);
    };
  }, [db, draft, ownerId]);

  // A photo that reads `uploading` when the screen opens may be a leftover of a reload or a closed
  // tab mid upload. The queue puts it back to `queued` (it holds the upload lock, so it never
  // touches a real upload of another tab), also offline.
  const leftover = rows.some((r) => r.state === 'uploading');
  useEffect(() => {
    if (leftover) kickUploads(groupId);
  }, [groupId, leftover]);

  const items = useMemo<Item[]>(() => {
    const local = new Map(rows.map((r) => [r.id, r]));
    const out: Item[] = [];
    for (const record of Object.values(state.attachments)) {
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
  }, [rows, state.attachments, ownerId, groupId]);

  const full = items.length >= MAX_PHOTOS_PER_OWNER;

  async function onFiles(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const files = [...(input.files ?? [])];
    input.value = '';
    if (files.length === 0) return;
    setProblem(null);
    setBusy(true);
    let room = MAX_PHOTOS_PER_OWNER - items.length;
    try {
      for (const file of files) {
        if (room <= 0) break;
        try {
          await addPhoto({ groupId, memberId, ownerType, ownerId }, file, { draft });
          room -= 1;
        } catch (error) {
          setProblem(
            error instanceof Error && error.message === 'Unknown group'
              ? a.section.saveFailed
              : imageErrorMessage(error),
          );
          break;
        }
      }
    } finally {
      setBusy(false);
    }
    if (!draft) kickUploads(groupId);
  }

  async function confirmRemove(item: Item) {
    setBusy(true);
    setRemoveFailed(false);
    try {
      await removePhoto(
        { groupId, memberId },
        item.photo.id,
        item.version === null ? null : { version: item.version },
      );
      setRemoving(null);
    } catch {
      setRemoveFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const viewingItem = items.find((i) => i.photo.id === viewing);
  const removingItem = items.find((i) => i.photo.id === removing);
  const notice = items.find((i) => i.notice === 'instance_full') !== undefined;

  return (
    <section className="photos" aria-labelledby="photos-title">
      <h2 id="photos-title">{a.section.title}</h2>
      {items.length === 0 && readOnly ? <p className="field__hint">{a.section.empty}</p> : null}
      {items.length > 0 || !readOnly ? (
        <ul className="photos__list">
          {items.map((item, index) => (
            <PhotoCard
              key={item.photo.id}
              item={item}
              ownerType={ownerType}
              label={a.section.open(index + 1, items.length)}
              removeLabel={a.removeN(index + 1)}
              readOnly={readOnly}
              onOpen={() => setViewing(item.photo.id)}
              onRemove={() => {
                setRemoveFailed(false);
                setRemoving(item.photo.id);
              }}
            />
          ))}
          {readOnly ? null : (
            // The add tile: thumbnail sized, greyed, last in the row. Off at the limit.
            <li className="photos__item">
              <button
                type="button"
                className="photos__thumb photos__add"
                aria-label={a.section.add}
                aria-describedby={full ? 'photos-limit' : undefined}
                disabled={full || busy}
                onClick={() => pick.current?.click()}
              >
                <span aria-hidden="true">+</span>
              </button>
            </li>
          )}
        </ul>
      ) : null}
      {items.some((i) => i.local === 'failed' && i.failure !== null) ? (
        <ul className="photos__problems">
          {items
            .filter((i) => i.local === 'failed' && i.failure !== null)
            .map((item) => (
              <li key={item.photo.id} className="photos__problem">
                <p className="field__error photos__error">
                  {item.failure === null ? null : a.failure[item.failure]}
                </p>
                {readOnly || item.failure === 'missing_file' ? null : (
                  <button
                    type="button"
                    className="button button--secondary"
                    onClick={() => {
                      void retryPhoto(db, item.photo.id).then(() => kickUploads(groupId));
                    }}
                  >
                    {a.retry}
                  </button>
                )}
              </li>
            ))}
        </ul>
      ) : null}
      {draft && items.length > 0 ? (
        <p className="field__hint">
          {ownerType === 'settlement' ? a.section.draftNoteSettlement : a.section.draftNote}
        </p>
      ) : null}
      {notice ? <Notice role="status">{a.notice.instanceFull}</Notice> : null}
      {problem !== null ? (
        <Notice tone="error" role="alert">
          {problem}
        </Notice>
      ) : null}

      {demo && props.readOnly !== true ? <DemoRefusal reason={t.demo.refused.photos} /> : null}
      {readOnly ? null : (
        <>
          {hasTouch() ? (
            <div className="button-row">
              <button
                type="button"
                className="button button--secondary"
                disabled={full || busy}
                onClick={() => camera.current?.click()}
              >
                {a.section.take}
              </button>
            </div>
          ) : null}
          {full ? (
            <p id="photos-limit" className="field__hint">
              {a.section.limit(MAX_PHOTOS_PER_OWNER)}
            </p>
          ) : null}
          <input
            ref={pick}
            type="file"
            accept="image/*"
            multiple
            hidden
            data-testid="photo-file-input"
            onChange={(e) => void onFiles(e)}
          />
          <input
            ref={camera}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            data-testid="photo-camera-input"
            onChange={(e) => void onFiles(e)}
          />
        </>
      )}

      {removingItem !== undefined ? (
        <div
          role="alertdialog"
          aria-labelledby="photo-confirm-title"
          aria-describedby="photo-confirm-body"
          className="confirm"
        >
          <h2 id="photo-confirm-title">{a.confirm.title}</h2>
          <p id="photo-confirm-body">
            {ownerType === 'settlement' ? a.confirm.bodySettlement : a.confirm.body}
          </p>
          {removeFailed ? (
            <Notice tone="error" role="alert">
              {a.confirm.failed}
            </Notice>
          ) : null}
          <div className="button-row">
            <button
              type="button"
              className="button button--danger"
              disabled={busy}
              onClick={() => void confirmRemove(removingItem)}
            >
              {a.confirm.yes}
            </button>
            <button
              type="button"
              className="button button--secondary"
              autoFocus
              onClick={() => setRemoving(null)}
            >
              {a.confirm.no}
            </button>
          </div>
        </div>
      ) : null}

      {viewingItem !== undefined ? (
        <PhotoViewer
          photos={items.map((i) => ({ photo: i.photo, canFetch: canFetch(i) }))}
          index={items.indexOf(viewingItem)}
          label={a.viewer.title}
          onIndex={(i) => setViewing(items[i]?.photo.id ?? null)}
          onClose={() => setViewing(null)}
        />
      ) : null}
    </section>
  );
}

interface CardProps {
  item: Item;
  label: string;
  /** "Remove photo N". */
  removeLabel: string;
  ownerType: Props['ownerType'];
  readOnly: boolean;
  onOpen: () => void;
  onRemove: () => void;
}

/** One 72px thumbnail with a remove icon button and a small status dot. */
function PhotoCard({ item, label, removeLabel, ownerType, readOnly, onOpen, onRemove }: CardProps) {
  const { file } = usePhotoFile(item.photo, canFetch(item));
  const stateText =
    item.local === null || item.local === 'remote'
      ? null
      : item.local === 'draft' && ownerType === 'settlement'
        ? a.states.draftSettlement
        : a.states[item.local];
  return (
    <li className="photos__item">
      <button type="button" className="photos__thumb" aria-label={label} onClick={onOpen}>
        {file.status === 'ready' ? (
          <img
            className="photos__image"
            src={file.url}
            width={item.photo.data.width}
            height={item.photo.data.height}
            alt=""
          />
        ) : (
          <span className="photos__placeholder">
            {file.status === 'loading'
              ? a.thumb.loading
              : file.status === 'missing'
                ? a.thumb.unavailable
                : a.thumb.loadFailed}
          </span>
        )}
      </button>
      {stateText !== null ? (
        <span className={`photos__dot photos__dot--${item.local}`} title={stateText}>
          <span className="photos__state">{stateText}</span>
        </span>
      ) : null}
      {readOnly ? null : (
        <button
          type="button"
          className="photos__remove"
          aria-label={removeLabel}
          onClick={onRemove}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
            <path
              d="M4 4l8 8M12 4l-8 8"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        </button>
      )}
    </li>
  );
}
