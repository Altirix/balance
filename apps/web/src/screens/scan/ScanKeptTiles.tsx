import { useObjectUrl } from '../../components/useObjectUrl';
import { t } from '../../i18n';
import '../../styles/badge.css';

/** Board ScanItemsDeskForm: stored at the save; a tap goes back to the keep switches. */
export function ScanKeptTiles(props: { count: number; picture: Blob | null; onOpen: () => void }) {
  const url = useObjectUrl(props.picture);
  const s = t.scan.scanned;
  return Array.from({ length: props.count }, (_, i) => (
    <li key={`kept-${i}`} className="photos__item" data-testid="scan-kept-tile">
      <button
        type="button"
        className="photos__thumb"
        aria-label={s.keptTile(i + 1, props.count)}
        onClick={props.onOpen}
      >
        {i === 0 && url !== null ? (
          <img className="photos__image photos__image--page" src={url} alt="" />
        ) : (
          <span className="photos__placeholder" />
        )}
      </button>
      <span className="badge badge--accent photos__kind" aria-hidden="true">
        {s.keptBadge}
      </span>
    </li>
  ));
}
