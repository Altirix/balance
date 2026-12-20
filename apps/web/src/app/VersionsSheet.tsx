import { useId } from 'react';
import { BottomSheet } from '../components/BottomSheet';
import { useModal } from '../components/useModal';
import { t } from '../i18n';
import type { ConflictItem } from '../sync/notices';
import '../styles/versions-sheet.css';

const s = t.syncNotices;

/**
 * "Both versions" (board ExpenseDetailConflictBoth): what changed on two devices, the version
 * shown now and the other one, then Keep shown and, where it can be restored, Use mine.
 */
export function VersionsSheet(props: {
  c: ConflictItem;
  title: string;
  /** Null when there is no version of mine to bring back. */
  onUseMine: (() => void) | null;
  onKeep: () => void;
  onClose: () => void;
}) {
  const uid = useId();
  const { rootRef, keepRef, onKeyDown } = useModal(props.onClose, false);
  const { c } = props;
  const shownBy = c.kind === 'won' ? t.common.you : (c.author ?? t.common.someone);
  return (
    <BottomSheet
      look="fit"
      modal={{ rootRef, onKeyDown }}
      titleId={`${uid}-title`}
      title={t.common.bothVersions}
      describedBy={`${uid}-lead`}
      closeLabel={t.common.close}
      closeRef={keepRef}
      onClose={props.onClose}
    >
      <p id={`${uid}-lead`} className="versions-sheet__lead">
        {s.sheetLead(props.title)}
      </p>
      <table className="versions-sheet__table">
        <caption className="sr-only">{s.versionsCaption(props.title)}</caption>
        <thead>
          <tr>
            <th scope="col">{t.common.what}</th>
            <th scope="col">{s.colNowBy(shownBy)}</th>
            <th scope="col">{c.kind === 'won' ? s.colOther : s.colYours}</th>
          </tr>
        </thead>
        <tbody>
          {c.rows.map((row) => (
            <tr key={`${row.label}:${row.now}:${row.after}`}>
              <th scope="row">{row.label}</th>
              <td>{row.now}</td>
              <td>{row.after}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="versions-sheet__actions">
        <button type="button" className="button button--secondary" onClick={props.onKeep}>
          {s.keepShown}
        </button>
        {props.onUseMine === null ? null : (
          <button
            type="button"
            className="button"
            aria-label={s.useMineLabel(props.title)}
            onClick={props.onUseMine}
          >
            {s.useMine}
          </button>
        )}
      </div>
    </BottomSheet>
  );
}
