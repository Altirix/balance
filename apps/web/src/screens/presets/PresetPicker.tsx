import type { PresetRecord } from '@balance/core';
import { t } from '../../i18n';
import type { PresetApplication } from '../../features/presets';
import { Notice } from '../expenses/fields';

interface PresetPickerProps {
  presets: readonly PresetRecord[];
  /** The chosen preset, or null for none. */
  chosenId: string | null;
  /** True once the split was changed by hand after the preset filled it. */
  edited: boolean;
  /** Result of applying the chosen preset to the date and amount, or null. */
  application: PresetApplication | null;
  dateLabel: string;
  memberName: (id: string) => string;
  onChoose: (presetId: string | null) => void;
}

/**
 * Preset chips of the expense form (wireframe wf-add-expense, element 6). One tap fills the
 * split. The notes under the chips come from core `applyPreset`: dropped members, percents
 * scaled to 100, or an equal split instead.
 */
export function PresetPicker(props: PresetPickerProps) {
  const p = t.presets.picker;
  const { application, chosenId } = props;
  const chosen = props.presets.find((x) => x.id === chosenId);

  return (
    <section className="stack" aria-labelledby="preset-picker-title">
      <h2 id="preset-picker-title" className="card__title">
        {p.label}
      </h2>
      <div className="chip-row" role="group" aria-labelledby="preset-picker-title">
        <button
          type="button"
          className="chip"
          aria-pressed={chosenId === null}
          onClick={() => props.onChoose(null)}
        >
          {p.none}
        </button>
        {props.presets.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className="chip"
            aria-pressed={preset.id === chosenId}
            onClick={() => props.onChoose(preset.id)}
          >
            {preset.data.name}
          </button>
        ))}
      </div>
      <p className="field__hint">{p.hint}</p>

      {chosen !== undefined && props.edited ? (
        <p className="field__hint">{p.editedNote(chosen.data.name)}</p>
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
                  ? p.memberDropped(props.memberName(w.memberId ?? ''), props.dateLabel)
                  : w.code === 'PERCENT_RESCALED'
                    ? p.percentRescaled
                    : p.fallbackEqual}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
