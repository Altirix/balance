import { useState } from 'react';
import type { PresetRecord } from '@balance/core';
import { t } from '../../i18n';
import { sortPresets } from '../../features/presets';
import { SavePresetBox } from './SavePresetBox';
import '../../styles/preset-menu.css';

interface PresetMenuProps {
  presets: readonly PresetRecord[];
  chosenId: string | null;
  /** The sub-line of each preset: how it splits. */
  lineOf: (preset: PresetRecord) => string;
  /** Choosing the ticked preset again chooses none. */
  onChoose: (presetId: string | null) => void;
  /** Equal and Shares splits can be saved as a preset (F07); null hides "Save this split…". */
  onSave: ((name: string) => Promise<string | null>) | null;
  canSave: boolean;
}

/**
 * The Preset ▾ menu of the split card (board AddExpenseMore): the presets in natural order with a
 * tick on the one in use, then "+ Save this split as a preset…", which asks for a name in place.
 */
export default function PresetMenu(props: PresetMenuProps) {
  const p = t.presets.picker;
  const [saving, setSaving] = useState(false);
  const [savedName, setSavedName] = useState<string | null>(null);
  if (props.onSave !== null && saving) {
    return (
      <div className="preset-menu__save">
        <SavePresetBox
          onSave={props.onSave}
          onDone={(name) => {
            setSaving(false);
            setSavedName(name);
          }}
        />
      </div>
    );
  }
  return (
    <>
      <p className="text-fine text-caps dropdown__title" aria-hidden="true">
        {t.common.presets}
      </p>
      <div role="group" aria-label={t.common.presets} className="preset-menu__list">
        {sortPresets(props.presets).map((preset) => {
          const chosen = preset.id === props.chosenId;
          return (
            <button
              key={preset.id}
              type="button"
              className="preset-menu__item"
              aria-pressed={chosen}
              aria-label={preset.data.name}
              aria-describedby={`preset-line-${preset.id}`}
              onClick={() => props.onChoose(chosen ? null : preset.id)}
            >
              <span className="preset-menu__name">{preset.data.name}</span>
              <span id={`preset-line-${preset.id}`} className="text-fine preset-menu__line">
                {props.lineOf(preset)}
              </span>
              {chosen ? (
                <span className="preset-menu__tick" aria-hidden="true">
                  ✓
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      {savedName !== null ? (
        <p role="status" className="preset-menu__status">
          {t.presets.saveAs.saved(savedName)}
        </p>
      ) : null}
      {props.onSave === null ? null : (
        <button
          type="button"
          className="preset-menu__save-link"
          disabled={!props.canSave}
          onClick={() => {
            setSavedName(null);
            setSaving(true);
          }}
        >
          {p.saveSplit}
        </button>
      )}
    </>
  );
}
