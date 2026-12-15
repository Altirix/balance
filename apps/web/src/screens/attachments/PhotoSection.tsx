import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import type { ProjectionState } from '@balance/core';
import { MAX_ATTACHMENTS_PER_OWNER, type AttachmentAddedPayload } from '@balance/schema';
import { useLiveQuery } from '../../db/live';
import { getDb } from '../../db/schema';
import { imageErrorMessage } from '../../features/attachments/image';
import {
  addPhoto,
  discardDrafts,
  photoRowsOf,
  removePhoto,
  retryPhoto,
} from '../../features/attachments/photos';
import { kickUploads } from '../../features/attachments/queue';
import { DemoRefusal, useIsDemoGroup } from '../../features/demo';
import { AddRow, Card } from '../../components/Card';
import { CameraIcon } from '../../components/icons';
import { t } from '../../i18n';
import { Notice } from '../expenses/fields';
import { PhotoViewer } from './PhotoViewer';
import { canFetch, photoItems, usePhotoFile, type Item } from './usePhotoFile';
import '../../styles/attachments.css';

const a = t.attachments;
type OwnerType = AttachmentAddedPayload['owner_type'];

interface Props {
  groupId: string;
  memberId: string;
  state: ProjectionState;
  ownerType: OwnerType;
  ownerId: string;
  /**
   * The owner is not saved yet (a new expense form): photos wait as drafts and the parent calls
   * `releaseDrafts` after it saves. Drafts that are left unsaved are dropped when this unmounts.
   */
  draft?: boolean;
  /** Inside another card's row (Settle up's "Add a photo"): no card frame or title of its own. */
  embedded?: boolean;
}

/** Why a photo could not be added. */
function addFailureText(error: unknown): string {
  const leftGroup = error instanceof Error && error.message === 'Unknown group';
  return leftGroup ? a.section.saveFailed : imageErrorMessage(error);
}

/**
 * The Photos card of one expense or settlement: thumbnails with their upload state, view, remove
 * (x, "Remove photo N", then a confirm), and an "Add a photo" row.
 * The public demo group takes no uploads (D36): its photos are shown only, with the reason.
 */
export function PhotoSection(props: Props) {
  const { groupId, memberId, state, ownerType, ownerId, draft = false, embedded = false } = props;
  const readOnly = useIsDemoGroup();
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
    return () => void discardDrafts(db, ownerId).catch(() => undefined);
  }, [db, draft, ownerId]);

  // A photo that reads `uploading` when the screen opens may be a leftover of a reload or a closed
  // tab. The queue puts it back under its lock, so a real upload of another tab is never touched.
  const leftover = rows.some((r) => r.state === 'uploading');
  useEffect(() => {
    if (leftover) kickUploads(groupId);
  }, [groupId, leftover]);

  const items = useMemo(
    () => photoItems(rows, state.attachments, ownerId, groupId),
    [rows, state.attachments, ownerId, groupId],
  );
  const full = items.length >= MAX_ATTACHMENTS_PER_OWNER;
  const settlement = ownerType === 'settlement';

  async function onFiles(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const files = [...(input.files ?? [])].slice(0, MAX_ATTACHMENTS_PER_OWNER - items.length);
    input.value = '';
    if (files.length === 0) return;
    setProblem(null);
    setBusy(true);
    try {
      for (const file of files) {
        await addPhoto({ groupId, memberId, ownerType, ownerId }, file, { draft });
      }
    } catch (error) {
      setProblem(addFailureText(error));
    } finally {
      setBusy(false);
    }
    if (!draft) kickUploads(groupId);
  }

  async function removeItem(item: Item) {
    const record = item.version === null ? null : { version: item.version };
    await removePhoto({ groupId, memberId }, item.photo.id, record);
  }

  function onFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = [...(event.currentTarget.files ?? [])];
    event.currentTarget.value = '';
    void addFiles(files);
  }

  async function confirmRemove(item: Item) {
    setBusy(true);
    setRemoveFailed(false);
    try {
      const record = item.version === null ? null : { version: item.version };
      await removePhoto({ groupId, memberId }, item.photo.id, record);
      setRemoving(null);
      if (viewing === item.photo.id) setViewing(nextAfter(items, item.photo.id));
    } catch {
      setRemoveFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const viewingIndex = items.findIndex((i) => i.photo.id === viewing);
  const removingItem = items.find((i) => i.photo.id === removing);
  return (
    <section className="photos" aria-labelledby="photos-title">
      <h2 id="photos-title" className="photos__title">
        {a.section.title}
      </h2>
      {items.length === 0 && readOnly ? <p className="field__hint">{a.section.empty}</p> : null}
      {items.length > 0 ? (
        <ul className="photos__list">
          {items.map((item, index) => (
            <PhotoCard
              key={item.photo.id}
              item={item}
              n={index + 1}
              total={items.length}
              settlement={settlement}
              readOnly={readOnly}
              onOpen={() => setViewing(item.photo.id)}
              onRemove={() => {
                setRemoveFailed(false);
                setRemoving(item.photo.id);
              }}
            />
          ))}
        </ul>
      ) : null}
      <Problems
        items={items}
        readOnly={readOnly}
        onRetry={(id) => void retryPhoto(db, id).then(() => kickUploads(groupId))}
      />
      {draft && items.length > 0 ? (
        <p className="field__hint">
          {settlement ? a.section.draftNoteSettlement : a.section.draftNote}
        </p>
      ) : null}
      {items.some((i) => i.notice === 'instance_full') ? (
        <Notice role="status">{a.notice.instanceFull}</Notice>
      ) : null}
      {problem !== null ? (
        <Notice tone="error" role="alert">
          {problem}
        </Notice>
      ) : null}
      {problemNotice}

      {readOnly ? <DemoRefusal reason={t.demo.refused.photos} /> : null}
      {readOnly ? null : (
        <AddControls
          off={full || busy}
          full={full}
          pick={pick}
          camera={camera}
          onFiles={(e) => void onFiles(e)}
        />
      )}

      {removingItem !== undefined ? (
        <RemoveConfirm
          settlement={settlement}
          failed={removeFailed}
          busy={busy}
          onYes={() => void confirmRemove(removingItem)}
          onNo={() => setRemoving(null)}
        />
      ) : null}

      {viewingIndex >= 0 ? (
        <PhotoViewer
          photos={items.map((i) => ({ photo: i.photo, canFetch: canFetch(i) }))}
          index={viewingIndex}
          label={a.viewer.title}
          onIndex={(i) => setViewing(items[i]?.photo.id ?? null)}
          onClose={() => setViewing(null)}
        />
      ) : null}
    </Frame>
  );
}

/** The Photos card, or a plain labelled group where a card row already holds the photos. */
function Frame({ embedded, children }: { embedded: boolean; children: ReactNode }) {
  if (!embedded) {
    return (
      <Card id="photos-title" title={a.section.title} className="photos">
        {children}
      </Card>
    );
  }
  return (
    <section className="photos photos--embedded" aria-label={a.section.title}>
      {children}
    </section>
  );
}

/** Add a photo, Take a photo on touch devices, the limit note, and the hidden file inputs. */
function AddControls(props: {
  off: boolean;
  full: boolean;
  pick: RefObject<HTMLInputElement | null>;
  camera: RefObject<HTMLInputElement | null>;
  onFiles: (event: ChangeEvent<HTMLInputElement>) => void;
}) {
  const input = (ref: typeof props.pick, extra: object, testId: string) => (
    <input
      ref={ref}
      type="file"
      accept="image/*"
      hidden
      data-testid={testId}
      onChange={props.onFiles}
      {...extra}
    />
  );
  return (
    <>
      <AddRow
        label={a.section.add}
        disabled={props.off}
        onClick={() => props.pick.current?.click()}
      />
      {window.matchMedia?.('(pointer: coarse)').matches ? (
        <AddRow
          label={a.section.take}
          Icon={CameraIcon}
          disabled={props.off}
          onClick={() => props.camera.current?.click()}
        />
      ) : null}
      {props.full ? (
        <p id="photos-limit" className="field__hint">
          {a.section.limit(MAX_ATTACHMENTS_PER_OWNER)}
        </p>
      ) : null}
      {input(props.pick, { multiple: true }, 'photo-file-input')}
      {input(props.camera, { capture: 'environment' }, 'photo-camera-input')}
    </>
  );
}

/** Failed uploads with their reason, and Try again where a retry can help. */
function Problems(props: { items: Item[]; readOnly: boolean; onRetry: (id: string) => void }) {
  const failed = props.items.filter((i) => i.local === 'failed' && i.failure !== null);
  if (failed.length === 0) return null;
  return (
    <ul className="photos__problems">
      {failed.map(({ photo, failure }) => (
        <li key={photo.id} className="photos__problem">
          <p className="field__error photos__error">
            {failure === null ? null : a.failure[failure]}
          </p>
          {props.readOnly || failure === 'missing_file' ? null : (
            <button
              type="button"
              className="button button--secondary"
              onClick={() => props.onRetry(photo.id)}
            >
              {t.common.tryAgain}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** "Remove this photo?" with Remove and Keep. */
function RemoveConfirm(props: {
  settlement: boolean;
  failed: boolean;
  busy: boolean;
  onYes: () => void;
  onNo: () => void;
}) {
  return (
    <div
      role="alertdialog"
      aria-labelledby="photo-confirm-title"
      aria-describedby="photo-confirm-body"
      className="confirm"
    >
      <h2 id="photo-confirm-title">{a.confirm.title}</h2>
      <p id="photo-confirm-body">{props.settlement ? a.confirm.bodySettlement : a.confirm.body}</p>
      {props.failed ? (
        <Notice tone="error" role="alert">
          {a.confirm.failed}
        </Notice>
      ) : null}
      <div className="button-row">
        <button
          type="button"
          className="button button--danger"
          disabled={props.busy}
          onClick={props.onYes}
        >
          {a.confirm.yes}
        </button>
        <button type="button" className="button button--secondary" autoFocus onClick={props.onNo}>
          {a.confirm.no}
        </button>
      </div>
    </div>
  );
}

interface CardProps {
  item: Item;
  n: number;
  total: number;
  settlement: boolean;
  readOnly: boolean;
  onOpen: () => void;
  onRemove: () => void;
}

/** One 72px thumbnail with a remove icon button and a small status dot. */
function PhotoCard({ item, n, total, settlement, readOnly, onOpen, onRemove }: CardProps) {
  const { file } = usePhotoFile(item.photo, canFetch(item));
  const { local } = item;
  const stateText =
    local === null || local === 'remote'
      ? null
      : local === 'draft' && settlement
        ? a.states.draftSettlement
        : a.states[local];
  const placeholder = {
    loading: t.common.loading,
    missing: a.thumb.unavailable,
    error: a.thumb.loadFailed,
  };
  const { width, height } = item.photo.data;
  return (
    <li className="photos__item">
      <button
        type="button"
        className="photos__thumb"
        aria-label={a.section.open(n, total)}
        onClick={onOpen}
      >
        {file.status === 'ready' ? (
          <img className="photos__image" src={file.url} {...{ width, height }} alt="" />
        ) : (
          <span className="photos__placeholder">{placeholder[file.status]}</span>
        )}
      </button>
      {stateText !== null ? (
        <span className={`photos__dot photos__dot--${local}`} title={stateText}>
          <span className="photos__state">{stateText}</span>
        </span>
      ) : null}
      {readOnly ? null : (
        <button
          type="button"
          className="photos__remove"
          aria-label={a.removeN(n)}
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
