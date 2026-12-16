import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { ProjectionState } from '@balance/core';
import { getDb } from '../../db/schema';
import { photoRowsOf, removePhoto } from '../../features/attachments/local';
import { t } from '../../i18n';
import { photoItems, type Item } from '../attachments/photo-items';
import { usePhotoFile } from '../attachments/usePhotoFile';
import { CloseIcon } from '../../components/icons';
import '../../styles/settle-photos.css';

/**
 * The photos picked for this payment, on Settle up itself (board SettleUpPhoto): a card per
 * photo with its thumbnail, "Photo added" and ×. They are drafts until Mark as paid, so × drops
 * one at once. Nothing while there is none.
 */
export function SettlePhotos(props: {
  groupId: string;
  memberId: string;
  state: ProjectionState;
  ownerId: string;
}) {
  const { groupId, memberId, ownerId } = props;
  const db = getDb();
  const rows = useLiveQuery(() => photoRowsOf(db, ownerId), [db, ownerId], []);
  const attachments = props.state.attachments;
  const items = useMemo(
    () => photoItems(rows, attachments, ownerId, groupId),
    [rows, attachments, ownerId, groupId],
  );
  if (items.length === 0) return null;
  return (
    <ul className="settle-photos" aria-label={t.attachments.section.title}>
      {items.map((item, i) => (
        <PhotoRow
          key={item.photo.id}
          item={item}
          number={i + 1}
          onRemove={() => void removePhoto({ groupId, memberId }, item.photo.id, null)}
        />
      ))}
    </ul>
  );
}

function PhotoRow({
  item,
  number,
  onRemove,
}: {
  item: Item;
  number: number;
  onRemove: () => void;
}) {
  const a = t.attachments;
  // A draft is on this device, so its file is always here.
  const { file } = usePhotoFile(item.photo, false);
  return (
    <li className="settle-photos__row">
      <span className="settle-photos__thumb">
        {file.status === 'ready' ? (
          <img
            src={file.url}
            width={item.photo.data.width}
            height={item.photo.data.height}
            alt=""
          />
        ) : null}
      </span>
      <span className="settle-photos__text">{a.added}</span>
      <button
        type="button"
        className="settle-photos__remove"
        aria-label={a.removeN(number)}
        onClick={onRemove}
      >
        <CloseIcon className="icon" />
      </button>
    </li>
  );
}
