import { useMemo, useState } from 'react';
import type { PresetRecord } from '@balance/core';
import { t } from '../../i18n';
import type { PresetApplication } from '../../features/presets';
import { Notice } from '../expenses/fields';
import { SavePresetBox } from './SavePresetBox';
import { sortPresets } from './sort';

interface PresetMenuProps {
  presets: readonly PresetRecord[];
  chosenId: string | null;
  onChoose: (presetId: string | null) => void;
  /** Shares splits can be saved as a preset (F07); null hides "Save this split…". */
  onSave: ((name: string) => Promise<string | null>) | null;
  canSave: boolean;
}

/**
 * The preset menu of the split card (board AddExpenseMore): a chip per preset in natural name
 * order, "No preset", and "Save this split…", which asks for a name. One tap fills the split.
 */
export function PresetMenu(props: PresetMenuProps) {
  const p = t.presets.picker;
  const sorted = useMemo(() => sortPresets(props.presets), [props.presets]);
  const [saving, setSaving] = useState(false);
  return (
    <div className="preset-menu">
      <div role="group" aria-label={p.group} className="cat-chips__row">
        {sorted.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className="cat-chip"
            aria-pressed={preset.id === props.chosenId}
            onClick={() => props.onChoose(preset.id)}
          >
            <span>{preset.data.name}</span>
          </button>
        ))}
        {props.chosenId === null ? null : (
          <button
            type="button"
            className="cat-chip"
            aria-pressed={false}
            onClick={() => props.onChoose(null)}
          >
            <span>{p.none}</span>
          </button>
        )}
        {props.onSave === null || saving ? null : (
          <button type="button" className="cat-chip cat-chip--more" onClick={() => setSaving(true)}>
            {t.sheets.split.saveSplit}
          </button>
        )}
      </div>
      {props.onSave !== null && saving ? (
        <SavePresetBox canSave={props.canSave} onSave={props.onSave} startOpen />
      ) : null}
    </div>
  );
}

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
      {application !== null && !application.ok ? (
        <Notice tone="error" role="alert">
          {application.error.code === 'NO_ACTIVE_MEMBERS' ? p.noActive : p.cannotApply}
        </Notice>
      ) : null}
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
