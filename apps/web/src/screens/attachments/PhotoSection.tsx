import { PlusIcon } from '../../components/icons';
import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from 'react';
import { PhotosSheet } from '../../components/PhotosSheet';
import { preloaded } from '../../app/lazy';
import { usePdfPageCount } from '../../features/attachments/pdf-view';
import { SectionLabel } from '../../components/Card';
import type { ProjectionState } from '@balance/core';
import { MAX_ATTACHMENTS_PER_OWNER, type AttachmentAddedPayload } from '@balance/schema';
import { imageErrorMessage } from '../../features/attachments/image';
import { addPhoto, removePhoto } from '../../features/attachments/photos';
import { kickUploads } from '../../features/attachments/queue';
import { ATTACHMENT_ACCEPT } from '../../features/attachments/pdf-file';
import {
  downloadPdfFile,
  dropDraftPhotos,
  retryUpload,
  useOwnerPhotoRows,
} from '../../features/attachments/stored';
import { DemoRefusal, useIsDemoGroup } from '../../features/demo';
import { loadLazyCopy, t } from '../../i18n';
import { isPdf, photoItems, type Item } from './usePhotoFile';
import { PhotoPage, RemoveConfirm } from './PhotoPage';
import { PhotoCard } from './PhotoCard';
import { Notice } from '../../components/Notice';
import '../../styles/attachments.css';

const a = t.attachments;

// The full-screen view loads on first use with the copy of the receipt viewer it shares, and with
// the screens after the first load so it opens offline too.
const ZoomPage = lazy(
  preloaded(() =>
    loadLazyCopy()
      .then(() => import('./ZoomPage'))
      .then((m) => ({ default: m.ZoomPage })),
  ),
);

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
  /**
   * Drop unsaved drafts when this section unmounts (default). A form with sub-views (Items, New
   * category) sets false and drops them itself when the whole form is left.
   */
  discardOnLeave?: boolean;
  /**
   * Edit form: removing a photo the expense already has waits for Save as well. The section hides
   * the held photos and hands each one to `onHold`; the parent removes them when it saves.
   */
  held?: { ids: ReadonlySet<string>; onHold: (photo: HeldPhoto) => void };
  /**
   * Pictures the save adds that are not photos yet (a scan's kept receipt): shown first, counted
   * in the limit of one expense.
   */
  coming?: { count: number; tiles: ReactNode } | undefined;
}

/** A photo whose removal waits for the form to be saved. */
export interface HeldPhoto {
  id: string;
  /** Projection version for `attachment.removed`, null while the photo's event is not queued. */
  version: number | null;
}

/** "Remove this photo?" on one photo, and whether the last try failed. */
interface Removal {
  id: string;
  failed: boolean;
}

/** Why a photo could not be added. */
function addFailureText(error: unknown): string {
  const leftGroup = error instanceof Error && error.message === 'Unknown group';
  return leftGroup ? a.section.saveFailed : imageErrorMessage(error);
}

/**
 * The photos of one owner as the section shows them: the log's and this device's, less the
 * photos an edit holds back. A form left without saving drops its draft photos, and a photo left
 * `uploading` by a reload or a closed tab goes back to the queue.
 */
function useSectionItems(props: Props): Item[] {
  const { groupId, state, ownerId, draft = false, held } = props;
  const discardOnLeave = props.discardOnLeave ?? true;
  const rows = useOwnerPhotoRows(ownerId);

  // A form that is left without saving drops its draft photos. Saved photos are `queued` by then.
  useEffect(() => {
    if (!draft || !discardOnLeave) return;
    return () => dropDraftPhotos(ownerId);
  }, [draft, discardOnLeave, ownerId]);

  // A photo that reads `uploading` when the screen opens may be a leftover of a reload or a closed
  // tab. The queue puts it back under its lock, so a real upload of another tab is never touched.
  const leftover = rows.some((r) => r.state === 'uploading');
  useEffect(() => {
    if (leftover) kickUploads(groupId);
  }, [groupId, leftover]);

  const heldIds = held?.ids;
  return useMemo(
    () =>
      photoItems(rows, state.attachments, ownerId, groupId).filter(
        (i) => heldIds?.has(i.photo.id) !== true,
      ),
    [rows, state.attachments, ownerId, groupId, heldIds],
  );
}

/**
 * Adding and removing photos: the buttons are off while one runs, a failed add shows `problem`,
 * and `removal` is the "Remove this photo?" on screen. `viewing` moves on when its photo goes.
 */
function usePhotoEdits(
  props: Props,
  items: Item[],
  viewing: { id: string | null; set: (id: string | null) => void },
) {
  const { groupId, memberId, ownerType, ownerId, draft = false, held } = props;
  const [problem, setProblem] = useState<string | null>(null);
  const [removal, setRemoval] = useState<Removal | null>(null);
  const [busy, setBusy] = useState(false);
  const coming = props.coming?.count ?? 0;

  /** Runs a change of the photos with the buttons off; `after` runs once it ends either way. */
  function work(task: () => Promise<void>, onFail: (error: unknown) => void, after = () => {}) {
    setBusy(true);
    task().then(
      () => {
        setBusy(false);
        after();
      },
      (error: unknown) => {
        onFail(error);
        setBusy(false);
        after();
      },
    );
  }

  async function removeItem(item: Item) {
    // A photo the expense had before this edit goes only when the edit is saved.
    if (held !== undefined && item.local !== 'draft') {
      held.onHold({ id: item.photo.id, version: item.version });
      return;
    }
    const record = item.version === null ? null : { version: item.version };
    await removePhoto({ groupId, memberId }, item.photo.id, record);
  }

  function addFiles(picked: File[], replacing?: Item) {
    const room = MAX_ATTACHMENTS_PER_OWNER - items.length - coming + (replacing ? 1 : 0);
    const files = picked.slice(0, room);
    if (files.length === 0) return;
    setProblem(null);
    work(
      async () => {
        for (const file of files) {
          await addPhoto({ groupId, memberId, ownerType, ownerId }, file, { draft });
        }
        // A retake keeps the new photo and drops the one it replaces.
        if (replacing !== undefined) await removeItem(replacing);
      },
      (error) => setProblem(addFailureText(error)),
      () => {
        if (!draft) kickUploads(groupId);
      },
    );
  }

  function confirmRemove(item: Item) {
    const id = item.photo.id;
    setRemoval({ id, failed: false });
    work(
      async () => {
        await removeItem(item);
        setRemoval(null);
        if (viewing.id === id) viewing.set(nextAfter(items, id));
      },
      () => setRemoval({ id, failed: true }),
    );
  }

  return { problem, removal, setRemoval, busy, addFiles, confirmRemove };
}

/**
 * The photos of one expense or settlement: thumbnails with their upload state, view, remove
 * (x, "Remove photo N", then a confirm), and a greyed "+" tile last in the row that adds one.
 * The public demo group takes no uploads (D36): its photos are shown only, with the reason.
 */
export function PhotoSection(props: Props) {
  const { groupId, state, ownerType, ownerId, draft = false } = props;
  const readOnly = useIsDemoGroup();
  const pick = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const items = useSectionItems(props);
  const edits = usePhotoEdits(props, items, { id: viewing, set: setViewing });
  const { problem, removal, setRemoval, busy, addFiles } = edits;
  const coming = props.coming?.count ?? 0;
  const full = items.length + coming >= MAX_ATTACHMENTS_PER_OWNER;
  const settlement = ownerType === 'settlement';

  const viewingIndex = items.findIndex((i) => i.photo.id === viewing);
  const viewingItem = items[viewingIndex];
  const problemNotice =
    problem === null ? null : (
      <Notice tone="error" role="alert">
        {problem}
      </Notice>
    );
  return (
    <section className="photos card-section" aria-labelledby="photos-title">
      <SectionLabel id="photos-title">{sectionTitle(items)}</SectionLabel>
      {items.length === 0 && readOnly ? <p className="field__hint">{a.section.empty}</p> : null}
      {items.length + coming > 0 || !readOnly ? (
        <ul className="photos__list">
          {props.coming?.tiles}
          {items.map((item, index) => (
            <PhotoCard
              key={item.photo.id}
              item={item}
              n={index + 1}
              total={items.length}
              settlement={settlement}
              onOpen={() => setViewing(item.photo.id)}
            />
          ))}
          {readOnly ? null : (
            <AddTile off={full || busy} full={full} onAdd={() => pick.current?.click()} />
          )}
        </ul>
      ) : null}
      <SectionNotices
        items={items}
        readOnly={readOnly}
        draftNote={draft && items.some((i) => i.local === 'draft')}
        settlement={settlement}
        onRetry={(id) => {
          retryUpload(groupId, id).catch(reportError);
        }}
      />
      {problemNotice}

      {readOnly ? <DemoRefusal reason={t.demo.refused.photos} /> : null}
      {readOnly ? null : (
        <AddControls
          off={full || busy}
          full={full}
          pick={pick}
          camera={camera}
          onFiles={(event) => {
            const files = [...(event.currentTarget.files ?? [])];
            event.currentTarget.value = '';
            addFiles(files);
          }}
        />
      )}

      {viewingItem === undefined ? null : (
        <OpenPhotos
          items={items}
          index={viewingIndex}
          confirming={removal !== null && removal.id === viewing}
          confirm={
            <RemoveConfirm
              settlement={settlement}
              pdf={isPdf(viewingItem)}
              failed={removal?.failed === true}
              busy={busy}
              onYes={() => edits.confirmRemove(viewingItem)}
              onNo={() => setRemoval(null)}
            />
          }
          notice={problemNotice}
          edit={
            readOnly
              ? undefined
              : {
                  busy,
                  full,
                  onRetake: (file) => addFiles([file], viewingItem),
                  onDownload: downloadFor(viewingItem, ownerTitle(state, ownerType, ownerId)),
                  onRemove: () => setRemoval({ id: viewingItem.photo.id, failed: false }),
                  onAdd: (files) => addFiles(files),
                  accept: ATTACHMENT_ACCEPT,
                }
          }
          onView={(id) => {
            setRemoval(null);
            setViewing(id);
          }}
        />
      )}
    </section>
  );
}

/** Where the Photos sheet is in a PDF: the page that shows. */
interface PdfAt {
  id: string;
  page: number;
}

/**
 * The Photos sheet on one photo of the row; `onView(null)` closes it. On a PDF the pager reads
 * "Page 1 of 3" and turns its pages before it moves to the next photo.
 */
function OpenPhotos(props: {
  items: readonly Item[];
  index: number;
  /** True while "Remove this photo?" shows in place of the buttons. */
  confirming: boolean;
  confirm: ReactNode;
  notice: ReactNode;
  edit: ComponentProps<typeof PhotosSheet>['edit'];
  onView: (id: string | null) => void;
}) {
  const { items, index, onView } = props;
  const item = items[index];
  const [at, setAt] = useState<PdfAt | null>(null);
  const id = item?.photo.id ?? '';
  // The page count is known once a page of the PDF was drawn.
  const here = { id, page: at?.id === id ? at.page : 0, pages: usePdfPageCount(id) ?? 1 };
  const [zoomed, setZoomed] = useState(false);
  if (item === undefined) return null;
  const pdf = isPdf(item);
  const back = (pdf && here.page > 0) || index > 0;
  const forward = (pdf && here.page < here.pages - 1) || index < items.length - 1;
  const onTurn = (step: -1 | 1) => {
    const page = here.page + step;
    if (pdf && page >= 0 && page < here.pages) setAt({ id, page });
    else onView(items[index + step]?.photo.id ?? null);
  };
  const pager = pdf
    ? { counter: a.pdf.page(here.page + 1, here.pages), back, forward, onTurn }
    : undefined;
  const sheet = (
    <PhotosSheet
      count={items.length}
      index={index}
      onIndex={(i) => onView(items[i]?.photo.id ?? null)}
      {...(pager === undefined ? {} : { pager })}
      confirm={props.confirming ? props.confirm : undefined}
      notice={props.notice}
      edit={props.edit}
      onEnlarge={() => setZoomed(true)}
      onClose={() => onView(null)}
    >
      <PhotoPage key={id} item={item} page={here.page} />
    </PhotosSheet>
  );
  // Full screen over the sheet, which stays open below it with the same page.
  return (
    <>
      {sheet}
      {zoomed ? (
        <Suspense fallback={null}>
          <ZoomPage
            key={id}
            item={item}
            page={here.page}
            pager={{
              counter:
                pager?.counter ??
                (items.length > 1 ? a.viewer.counter(index + 1, items.length) : null),
              back,
              forward,
              onTurn,
            }}
            onClose={() => setZoomed(false)}
          />
        </Suspense>
      ) : null}
    </>
  );
}

/** The greyed "+" tile last in the row: picks photos or PDFs. */
function AddTile(props: { off: boolean; full: boolean; onAdd: () => void }) {
  return (
    <li className="photos__item">
      <button
        type="button"
        className="photos__thumb photos__add"
        aria-label={a.section.add}
        aria-describedby={props.full ? 'photos-limit' : undefined}
        disabled={props.off}
        onClick={props.onAdd}
      >
        <PlusIcon className="icon" />
      </button>
    </li>
  );
}

/** "Take a photo" on touch devices, the limit note, and the hidden file inputs (photos or PDFs). */
function AddControls(props: {
  off: boolean;
  full: boolean;
  pick: RefObject<HTMLInputElement | null>;
  camera: RefObject<HTMLInputElement | null>;
  onFiles: (event: ChangeEvent<HTMLInputElement>) => void;
}) {
  const input = (ref: typeof props.pick, accept: string, extra: object, testId: string) => (
    <input
      ref={ref}
      type="file"
      accept={accept}
      hidden
      data-testid={testId}
      onChange={props.onFiles}
      {...extra}
    />
  );
  return (
    <>
      {window.matchMedia?.('(pointer: coarse)').matches ? (
        <div className="button-row">
          <button
            type="button"
            className="button button--secondary"
            disabled={props.off}
            onClick={() => props.camera.current?.click()}
          >
            {a.section.take}
          </button>
        </div>
      ) : null}
      {props.full ? (
        <p id="photos-limit" className="field__hint">
          {a.section.limit(MAX_ATTACHMENTS_PER_OWNER)}
        </p>
      ) : null}
      {input(props.pick, ATTACHMENT_ACCEPT, { multiple: true }, 'photo-file-input')}
      {input(props.camera, 'image/*', { capture: 'environment' }, 'photo-camera-input')}
    </>
  );
}

/** Failed uploads, the note on draft photos, and why queued photos wait for the host. */
function SectionNotices(props: {
  items: Item[];
  readOnly: boolean;
  draftNote: boolean;
  settlement: boolean;
  onRetry: (id: string) => void;
}) {
  const { items } = props;
  return (
    <>
      <Problems items={items} readOnly={props.readOnly} onRetry={props.onRetry} />
      {props.draftNote ? (
        <p className="field__hint">
          {props.settlement ? a.section.draftNoteSettlement : a.section.draftNote}
        </p>
      ) : null}
      {items.some((i) => i.notice === 'instance_full') ? (
        <Notice tone="warning" role="status">
          {a.notice.instanceFull}
        </Notice>
      ) : null}
      {items.some((i) => i.notice === 'group_full') ? (
        <Notice tone="warning" role="status">
          {a.notice.groupFull}
        </Notice>
      ) : null}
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
          <Notice tone="warning" role="status" className="photos__error">
            {failure === null ? null : a.failure[failure]}
          </Notice>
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

/** "Photos", or "Photos · Files" when a PDF is among them. */
function sectionTitle(items: readonly Item[]): string {
  return items.some(isPdf) ? a.section.titleFiles : a.section.title;
}

/** For a PDF: hands its file on this device to the browser as `<title>.pdf`. */
function downloadFor(item: Item, title: string): (() => void) | undefined {
  if (!isPdf(item)) return undefined;
  return () => {
    downloadPdfFile(item.photo.id, title).catch(reportError);
  };
}

/** The title of the photos' owner, for a download name. */
function ownerTitle(state: ProjectionState, ownerType: OwnerType, ownerId: string): string {
  if (ownerType === 'settlement') return t.attachments.pdf.kind;
  return state.expenses[ownerId]?.data.title ?? t.attachments.pdf.kind;
}

/** The photo after the one that goes, or the one before it when it was last; null when none. */
function nextAfter(items: readonly Item[], id: string): string | null {
  const index = items.findIndex((i) => i.photo.id === id);
  return (items[index + 1] ?? items[index - 1])?.photo.id ?? null;
}
