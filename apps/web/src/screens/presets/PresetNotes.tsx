import type { PresetRecord } from '@balance/core';
import { t } from '../../i18n';
import type { PresetApplication } from '../../features/presets';
import { Notice } from '../../components/Notice';
import '../../styles/preset-notes.css';

interface PresetNotesProps {
  chosen: PresetRecord | undefined;
  edited: boolean;
  application: PresetApplication | null;
  dateLabel: string;
  memberName: (id: string) => string;
}

/**
 * What the chosen preset did, from core `applyPreset`: changed by hand, dropped members, percents
 * scaled to 100, an equal split instead, or why it could not fill the split.
 */
export function PresetNotes({
  chosen,
  edited,
  application,
  dateLabel,
  memberName,
}: PresetNotesProps) {
  const p = t.presets.picker;
  return (
    <>
      {chosen !== undefined && edited ? (
        <p className="split-card__note">{p.editedNote(chosen.data.name)}</p>
      ) : null}
      <Notice tone="error" role="alert">
        {application !== null &&
          !application.ok &&
          (application.error.code === 'NO_ACTIVE_MEMBERS' ? p.noActive : p.cannotApply)}
      </Notice>
      {application?.ok === true && application.warnings.length > 0 ? (
        <div role="status" aria-label={p.warningsLabel} className="notice">
          <ul className="preset-notes">
            {application.warnings.map((w) => (
              <li key={`${w.code}-${w.memberId ?? ''}`}>
                {w.code === 'MEMBER_DROPPED'
                  ? p.memberDropped(memberName(w.memberId ?? ''), dateLabel)
                  : w.code === 'PERCENT_RESCALED'
                    ? p.percentRescaled
                    : p.fallbackEqual}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}
