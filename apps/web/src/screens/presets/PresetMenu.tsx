import { useMemo, useState } from 'react';
import type { PresetRecord } from '@balance/core';
import { t } from '../../i18n';
import type { PresetLine } from '../../features/presets';
import { SavePresetBox } from './SavePresetBox';
import { sortPresets } from './sort';
import '../../styles/preset-menu.css';

interface PresetMenuProps {
  presets: readonly PresetRecord[];
  chosenId: string | null;
  /** The sub-line of each preset: how it splits. */
  lineOf: (preset: PresetRecord) => PresetLine;
  /** Choosing the ticked preset again chooses none. */
  onChoose: (presetId: string | null) => void;
  /** Equal and Shares splits can be saved as a preset (F07); null hides "Save this split…". */
  onSave: ((name: string) => Promise<string | null>) | null;
  canSave: boolean;
}

/** The text of a preset's sub-line. */
function presetLineText(line: PresetLine): string {
  const p = t.presets.picker;
  switch (line.kind) {
    case 'equal-all':
      return p.lineEqualAll;
    case 'equal':
      return p.lineEqual(line.count);
    case 'named':
      return p.lineNamed(line.rows.map((r) => p.namedRow(r.name, r.value)).join(', '));
    case 'ratio':
      return p.lineRatio(line.values);
  }
}

/**
 * The Preset ▾ menu of the split card (board AddExpenseMore): a "Presets" list in natural name
 * order, each with how it splits and a tick on the one in use, then "+ Save this split as a
 * preset…", which asks for a name in the same menu. One tap fills the split.
 */
export default function PresetMenu(props: PresetMenuProps) {
  const p = t.presets.picker;
  const sorted = useMemo(() => sortPresets(props.presets), [props.presets]);
  const [saving, setSaving] = useState(false);
  const [savedName, setSavedName] = useState<string | null>(null);
  if (props.onSave !== null && saving) {
    return (
      <div className="preset-menu__save">
        <SavePresetBox
          canSave={props.canSave}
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
      <p className="preset-menu__title" aria-hidden="true">
        {t.common.presets}
      </p>
      <div role="group" aria-label={t.common.presets} className="preset-menu__list">
        {sorted.map((preset) => {
          const chosen = preset.id === props.chosenId;
          const line = presetLineText(props.lineOf(preset));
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
              <span id={`preset-line-${preset.id}`} className="preset-menu__line">
                {line}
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
