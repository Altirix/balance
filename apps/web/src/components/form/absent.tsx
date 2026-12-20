import { t } from '../../i18n';

/**
 * A name in the split or payer rows, with the red line of someone not in the group on the date:
 * "Left 5 Jun" (a screen reader also hears ", before this date") or "Not in the group on this date".
 */
export function AbsentWho(props: {
  name: string;
  id: string;
  absent: ReadonlyMap<string, string | null>;
}) {
  const s = t.sheets.split;
  const left = props.absent.get(props.id) ?? null;
  return (
    <span className="split-line__who">
      <span className="split-line__name">{props.name}</span>
      {!props.absent.has(props.id) ? null : left === null ? (
        <span className="split-line__left">{s.notInGroup}</span>
      ) : (
        <span className="split-line__left">
          {s.leftOn(left)}
          <span className="sr-only">{s.leftBefore}</span>
        </span>
      )}
    </span>
  );
}
