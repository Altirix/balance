import { PlusIcon } from '../../components/icons';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  lazy,
  Suspense,
  useState,
  type ChangeEvent,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from 'react';
import { SectionLabel } from '../../components/Card';
import { PhotosSheet } from '../../components/PhotosSheet';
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
import { ATTACHMENT_ACCEPT } from '../../features/attachments/pdf-file';
import { DemoRefusal, useIsDemoGroup } from '../../features/demo';
import { loadLazyCopy, t } from '../../i18n';
import { preloaded } from '../../app/lazy';
import { downloadBlob, fileNamePart } from '../../features/export/download';
import { canFetch, isPdf, photoItems, usePhotoFile, type Item } from './usePhotoFile';
import { usePdfPage } from './usePdfPage';
import { MagnifiedPicture } from './MagnifiedPicture';
import { Notice } from '../../components/Notice';
import '../../styles/attachments.css';

const a = t.attachments;

// The full-screen view loads on first use with the copy of the receipt viewer it shares, and with
// the screens after the first load so it opens offline too.
const ZoomPage = lazy(preloaded(() => loadLazyCopy().then(() => import('./ZoomPage'))));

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

/** Why a photo could not be added. */
function addFailureText(error: unknown): string {
  const leftGroup = error instanceof Error && error.message === 'Unknown group';
  return leftGroup ? a.section.saveFailed : imageErrorMessage(error);
}

/**
 * The photos of one expense or settlement: thumbnails with their upload state, view, remove
 * (x, "Remove photo N", then a confirm), and a greyed "+" tile last in the row that adds one.
 * The public demo group takes no uploads (D36): its photos are shown only, with the reason.
 */
export function PhotoSection(props: Props) {
  const { groupId, memberId, state, ownerType, ownerId, draft = false, held } = props;
  const discardOnLeave = props.discardOnLeave ?? true;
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
    if (!draft || !discardOnLeave) return;
    return () => void discardDrafts(db, ownerId).catch(() => undefined);
  }, [db, draft, discardOnLeave, ownerId]);

  // A photo that reads `uploading` when the screen opens may be a leftover of a reload or a closed
  // tab. The queue puts it back under its lock, so a real upload of another tab is never touched.
  const leftover = rows.some((r) => r.state === 'uploading');
  useEffect(() => {
    if (leftover) kickUploads(groupId);
  }, [groupId, leftover]);

  const heldIds = held?.ids;
  const items = useMemo(
    () =>
      photoItems(rows, state.attachments, ownerId, groupId).filter(
        (i) => heldIds?.has(i.photo.id) !== true,
      ),
    [rows, state.attachments, ownerId, groupId, heldIds],
  );
  const coming = props.coming?.count ?? 0;
  const full = items.length + coming >= MAX_ATTACHMENTS_PER_OWNER;
  const settlement = ownerType === 'settlement';

  async function addFiles(picked: File[], replacing?: Item) {
    const room = MAX_ATTACHMENTS_PER_OWNER - items.length - coming + (replacing ? 1 : 0);
    const files = picked.slice(0, room);
    if (files.length === 0) return;
    setProblem(null);
    setBusy(true);
    try {
      for (const file of files) {
        await addPhoto({ groupId, memberId, ownerType, ownerId }, file, { draft });
      }
      // A retake keeps the new photo and drops the one it replaces.
      if (replacing !== undefined) await removeItem(replacing);
    } catch (error) {
      setProblem(addFailureText(error));
    } finally {
      setBusy(false);
    }
    if (!draft) kickUploads(groupId);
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

  function onFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = [...(event.currentTarget.files ?? [])];
    event.currentTarget.value = '';
    void addFiles(files);
  }

  async function confirmRemove(item: Item) {
    setBusy(true);
    setRemoveFailed(false);
    try {
      await removeItem(item);
      setRemoving(null);
      if (viewing === item.photo.id) setViewing(nextAfter(items, item.photo.id));
    } catch {
      setRemoveFailed(true);
    } finally {
      setBusy(false);
    }
  }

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
            <li className="photos__item">
              <button
                type="button"
                className="photos__thumb photos__add"
                aria-label={a.section.add}
                aria-describedby={full ? 'photos-limit' : undefined}
                disabled={full || busy}
                onClick={() => pick.current?.click()}
              >
                <PlusIcon className="icon" />
              </button>
            </li>
          )}
        </ul>
      ) : null}
      <Problems
        items={items}
        readOnly={readOnly}
        onRetry={(id) => void retryPhoto(db, id).then(() => kickUploads(groupId))}
      />
      {draft && items.some((i) => i.local === 'draft') ? (
        <p className="field__hint">
          {settlement ? a.section.draftNoteSettlement : a.section.draftNote}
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
      {problemNotice}

      {readOnly ? <DemoRefusal reason={t.demo.refused.photos} /> : null}
      {readOnly ? null : (
        <AddControls off={full || busy} full={full} pick={pick} camera={camera} onFiles={onFiles} />
      )}

      {viewingItem === undefined ? null : (
        <OpenPhotos
          items={items}
          index={viewingIndex}
          confirming={removing === viewing}
          confirm={
            <RemoveConfirm
              settlement={settlement}
              pdf={isPdf(viewingItem)}
              failed={removeFailed}
              busy={busy}
              onYes={() => void confirmRemove(viewingItem)}
              onNo={() => setRemoving(null)}
            />
          }
          notice={problemNotice}
          edit={
            readOnly
              ? undefined
              : {
                  busy,
                  full,
                  onRetake: (file) => void addFiles([file], viewingItem),
                  onDownload: downloadFor(viewingItem, ownerTitle(state, ownerType, ownerId)),
                  onRemove: () => {
                    setRemoveFailed(false);
                    setRemoving(viewingItem.photo.id);
                  },
                  onAdd: (files) => void addFiles(files),
                  accept: ATTACHMENT_ACCEPT,
                }
          }
          onView={(id) => {
            setRemoving(null);
            setViewing(id);
          }}
        />
      )}
    </section>
  );
}

/** Where the Photos sheet is in a PDF: the page that shows and the page count once known. */
interface PdfAt {
  id: string;
  page: number;
  pages: number;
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
  const here = at?.id === id ? at : { id, page: 0, pages: 1 };
  const onPages = useCallback(
    (pages: number) =>
      setAt((was) => (was?.id === id ? { ...was, pages } : { id, page: 0, pages })),
    [id],
  );
  const [zoomed, setZoomed] = useState(false);
  if (item === undefined) return null;
  const pdf = isPdf(item);
  const back = (pdf && here.page > 0) || index > 0;
  const forward = (pdf && here.page < here.pages - 1) || index < items.length - 1;
  const onTurn = (step: -1 | 1) => {
    const page = here.page + step;
    if (pdf && page >= 0 && page < here.pages) setAt({ ...here, page });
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
      <PhotoPage key={id} item={item} page={here.page} onPages={onPages} />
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
            counter={
              pager?.counter ??
              (items.length > 1 ? a.viewer.counter(index + 1, items.length) : null)
            }
            back={back}
            forward={forward}
            onTurn={onTurn}
            onClose={() => setZoomed(false)}
          />
        </Suspense>
      ) : null}
    </>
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

function confirmBody(settlement: boolean, pdf: boolean): string {
  if (pdf) return settlement ? a.pdf.confirmBodySettlement : a.pdf.confirmBody;
  return settlement ? a.confirm.bodySettlement : a.confirm.body;
}

/** "Remove this photo?" (or PDF) with Remove and Keep. */
function RemoveConfirm(props: {
  settlement: boolean;
  pdf: boolean;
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
      <h2 id="photo-confirm-title">{props.pdf ? a.pdf.confirmTitle : a.confirm.title}</h2>
      <p id="photo-confirm-body">{confirmBody(props.settlement, props.pdf)}</p>
      <Notice tone="error" role="alert">
        {props.failed && a.confirm.failed}
      </Notice>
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
          {props.pdf ? a.pdf.keep : a.confirm.no}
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
  onOpen: () => void;
}

/** One 72px thumbnail with a small status dot; a PDF shows its first page and a PDF tag. */
function PhotoCard({ item, n, total, settlement, onOpen }: CardProps) {
  const { file } = usePhotoFile(item.photo, canFetch(item));
  const pdf = isPdf(item);
  const page = usePdfPage(item.photo.id, pdf && file.status === 'ready' ? file.blob : null, 0);
  const { local } = item;
  // A sent photo is like one from another device: no dot (board ExpenseDetailPhotos).
  const stateText =
    local === null || local === 'remote' || local === 'uploaded'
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
  const size = width === null || height === null ? {} : { width, height };
  // A PDF waits for its file, then for its first page to be drawn.
  const shown = pdf && file.status === 'ready' ? page : file;
  return (
    <li className="photos__item">
      <button
        type="button"
        className="photos__thumb"
        aria-label={pdf ? a.section.openPdf(n, total) : a.section.open(n, total)}
        onClick={onOpen}
      >
        {shown.status === 'ready' ? (
          <img
            className={pdf ? 'photos__image photos__image--page' : 'photos__image'}
            src={shown.url}
            {...size}
            alt=""
          />
        ) : (
          <span className="photos__placeholder">{placeholder[shown.status]}</span>
        )}
      </button>
      {pdf ? <PdfTag /> : null}
      {stateText !== null ? (
        <span className={`photos__dot photos__dot--${local}`} title={stateText}>
          <span className="photos__state">{stateText}</span>
        </span>
      ) : null}
    </li>
  );
}

/** The PDF tag on a tile and on a page of the sheet (shared badge). */
function PdfTag() {
  return (
    <span className="badge badge--accent photos__kind" aria-hidden="true">
      {a.pdf.kind}
    </span>
  );
}

/** "Photos", or "Photos · Files" when a PDF is among them. */
function sectionTitle(items: readonly Item[]): string {
  return items.some(isPdf) ? a.section.titleFiles : a.section.title;
}

/** For a PDF: hands its file on this device to the browser as `<title>.pdf`. */
function downloadFor(item: Item, title: string): (() => void) | undefined {
  if (!isPdf(item)) return undefined;
  return () =>
    void getDb()
      .blobs.get(item.photo.id)
      .then((row) => {
        if (row !== undefined) downloadBlob(row.blob, `${fileNamePart(title)}.pdf`);
      });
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

/** One page of the Photos sheet: the full photo or a page of a PDF, or why it does not show. */
function PhotoPage(props: { item: Item; page: number; onPages: (pages: number) => void }) {
  const { item, page, onPages } = props;
  const { file, retry } = usePhotoFile(item.photo, canFetch(item));
  const pdf = isPdf(item);
  const drawn = usePdfPage(item.photo.id, pdf && file.status === 'ready' ? file.blob : null, page);
  const pages = drawn.status === 'ready' ? drawn.pages : null;
  useEffect(() => {
    if (pages !== null) onPages(pages);
  }, [pages, onPages]);
  const { width, height } = item.photo.data;
  if (file.status === 'ready' && pdf) {
    if (drawn.status === 'error') return <p role="alert">{a.pdf.failed}</p>;
    if (drawn.status === 'loading') return <p role="status">{a.pdf.loading}</p>;
    return (
      <div className="photos__pdf">
        <MagnifiedPicture
          url={drawn.url}
          width={drawn.width}
          height={drawn.height}
          lines={drawn.lines}
          alt={a.pdf.alt(page + 1, drawn.pages)}
          className="photos-sheet__picture"
        />
        <PdfTag />
      </div>
    );
  }
  if (file.status === 'ready' && width !== null && height !== null) {
    return (
      <MagnifiedPicture
        url={file.url}
        width={width}
        height={height}
        alt={a.viewer.alt}
        className="photos-sheet__picture"
      />
    );
  }
  if (file.status === 'ready') return <img src={file.url} alt={a.viewer.alt} />;
  if (file.status === 'error') {
    return (
      <div className="stack">
        <p role="alert">{a.viewer.loadFailed}</p>
        <button type="button" className="button button--secondary" onClick={retry}>
          {a.viewer.retryLoad}
        </button>
      </div>
    );
  }
  return <p role="status">{file.status === 'loading' ? a.viewer.loading : a.viewer.unavailable}</p>;
}
