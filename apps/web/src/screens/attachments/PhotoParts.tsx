import type { ChangeEvent, RefObject } from 'react';
import type { AttachmentAddedPayload } from '@balance/schema';
import { MAX_PHOTOS_PER_OWNER } from '../../features/attachments/constants';
import { t } from '../../i18n';
import { Notice } from '../expenses/fields';
import { canFetch, type Item } from './photo-items';
import { usePhotoFile } from './usePhotoFile';

const a = t.attachments;
type OwnerType = AttachmentAddedPayload['owner_type'];

function hasTouch(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
}

interface PhotoListProps {
  items: Item[];
  ownerType: OwnerType;
  readOnly: boolean;
  /** The add tile is off: at the limit or while busy. */
  addOff: boolean;
  full: boolean;
  onOpen: (id: string) => void;
  onRemove: (id: string) => void;
  onAdd: () => void;
}

/** The thumbnails, then the greyed "+" tile that adds a photo. */
export function PhotoList(props: PhotoListProps) {
  const { items, ownerType, readOnly } = props;
  return (
    <ul className="photos__list">
      {items.map((item, index) => (
        <PhotoCard
          key={item.photo.id}
          item={item}
          ownerType={ownerType}
          label={a.section.open(index + 1, items.length)}
          removeLabel={a.removeN(index + 1)}
          readOnly={readOnly}
          onOpen={() => props.onOpen(item.photo.id)}
          onRemove={() => props.onRemove(item.photo.id)}
        />
      ))}
      {readOnly ? null : (
        // The add tile: thumbnail sized, greyed, last in the row. Off at the limit.
        <li className="photos__item">
          <button
            type="button"
            className="photos__thumb photos__add"
            aria-label={a.section.add}
            aria-describedby={props.full ? 'photos-limit' : undefined}
            disabled={props.addOff}
            onClick={props.onAdd}
          >
            <span aria-hidden="true">+</span>
          </button>
        </li>
      )}
    </ul>
  );
}

interface PhotoProblemsProps {
  items: Item[];
  readOnly: boolean;
  onRetry: (id: string) => void;
}

/** Failed uploads with their reason, and Retry where a retry can help. */
export function PhotoProblems({ items, readOnly, onRetry }: PhotoProblemsProps) {
  const failed = items.filter((i) => i.local === 'failed' && i.failure !== null);
  if (failed.length === 0) return null;
  return (
    <ul className="photos__problems">
      {failed.map((item) => (
        <li key={item.photo.id} className="photos__problem">
          <p className="field__error photos__error">
            {item.failure === null ? null : a.failure[item.failure]}
          </p>
          {readOnly || item.failure === 'missing_file' ? null : (
            <button
              type="button"
              className="button button--secondary"
              onClick={() => onRetry(item.photo.id)}
            >
              {t.common.tryAgain}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

interface AddControlsProps {
  full: boolean;
  busy: boolean;
  pick: RefObject<HTMLInputElement | null>;
  camera: RefObject<HTMLInputElement | null>;
  onFiles: (event: ChangeEvent<HTMLInputElement>) => void;
}

/** "Take a photo" on touch devices, the limit note, and the hidden file inputs. */
export function AddControls({ full, busy, pick, camera, onFiles }: AddControlsProps) {
  return (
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
        onChange={onFiles}
      />
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        data-testid="photo-camera-input"
        onChange={onFiles}
      />
    </>
  );
}

interface RemoveConfirmProps {
  ownerType: OwnerType;
  failed: boolean;
  busy: boolean;
  onYes: () => void;
  onNo: () => void;
}

/** "Remove this photo?" with Remove and Keep. */
export function RemoveConfirm({ ownerType, failed, busy, onYes, onNo }: RemoveConfirmProps) {
  return (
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
      {failed ? (
        <Notice tone="error" role="alert">
          {a.confirm.failed}
        </Notice>
      ) : null}
      <div className="button-row">
        <button type="button" className="button button--danger" disabled={busy} onClick={onYes}>
          {a.confirm.yes}
        </button>
        <button type="button" className="button button--secondary" autoFocus onClick={onNo}>
          {a.confirm.no}
        </button>
      </div>
    </div>
  );
}

interface CardProps {
  item: Item;
  label: string;
  /** "Remove photo N". */
  removeLabel: string;
  ownerType: OwnerType;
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
              ? t.common.loading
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
