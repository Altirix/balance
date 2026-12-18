import { t } from '../../i18n';
import type { ActivityEntry } from '../../features/activity';

/** The kept and the replaced version of a conflict. */
export function Versions({
  id,
  conflict,
}: {
  id?: string;
  conflict: NonNullable<ActivityEntry['conflict']>;
}) {
  const c = t.activity.conflict;
  return (
    <div className="activity-versions" id={id} role="group" aria-label={t.common.bothVersions}>
      {conflict.map((version) => (
        <section key={version.kind} className="activity-version">
          <h3>{version.kind === 'kept' ? c.kept : c.replaced}</h3>
          {version.lines.map((text, i) => (
            <p className="activity-panel__line" key={i}>
              {text}
            </p>
          ))}
        </section>
      ))}
    </div>
  );
}
