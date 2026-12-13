import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { ProjectionState } from '@balance/core';
import type { AttachmentAddedPayload } from '@balance/schema';
import { getDb } from '../../db/schema';
import { t } from '../../i18n';
import { MAX_PHOTOS_PER_OWNER } from '../../features/attachments/constants';
import {
  addPhoto,
  discardDrafts,
  photoRowsOf,
  removePhoto,
  retryPhoto,
} from '../../features/attachments/local';
import { kickUploads } from '../../features/attachments/queue';
import { DemoRefusal, useIsDemoGroup } from '../../features/demo';
import { Notice } from '../expenses/fields';
import { PhotoViewer } from './PhotoViewer';
import { addFailureText, canFetch, photoItems, type Item } from './photo-items';
import { AddControls, PhotoList, PhotoProblems, RemoveConfirm } from './PhotoParts';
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

  const items = useMemo(
    () => photoItems(rows, state.attachments, ownerId, groupId),
    [rows, state.attachments, ownerId, groupId],
  );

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
          setProblem(addFailureText(error));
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
        <PhotoList
          items={items}
          ownerType={ownerType}
          readOnly={readOnly}
          addOff={full || busy}
          full={full}
          onOpen={setViewing}
          onRemove={(id) => {
            setRemoveFailed(false);
            setRemoving(id);
          }}
          onAdd={() => pick.current?.click()}
        />
      ) : null}
      <PhotoProblems
        items={items}
        readOnly={readOnly}
        onRetry={(id) => {
          void retryPhoto(db, id).then(() => kickUploads(groupId));
        }}
      />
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
        <AddControls
          full={full}
          busy={busy}
          pick={pick}
          camera={camera}
          onFiles={(e) => void onFiles(e)}
        />
      )}

      {removingItem !== undefined ? (
        <RemoveConfirm
          ownerType={ownerType}
          failed={removeFailed}
          busy={busy}
          onYes={() => void confirmRemove(removingItem)}
          onNo={() => setRemoving(null)}
        />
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
