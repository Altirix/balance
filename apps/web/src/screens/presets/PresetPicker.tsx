import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { PresetRecord } from '@balance/core';
import { t } from '../../i18n';
import type { PresetApplication } from '../../features/presets';
import { Notice } from '../expenses/fields';
import { sortPresets } from './sort';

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
 * Preset field of the expense form (wireframe wf-add-expense, element 6). Collapsed it is one
 * row: the label and the chosen preset as a button. The button opens an inline list in natural
 * name order ("Preset 2" before "Preset 10"). One tap fills the split.
 * The notes under the field come from core `applyPreset`: dropped members, percents scaled to
 * 100, or an equal split instead.
 */
export function PresetPicker(props: PresetPickerProps) {
  const p = t.presets.picker;
  const { application, chosenId } = props;
  const chosen = props.presets.find((x) => x.id === chosenId);
  const sorted = useMemo(() => sortPresets(props.presets), [props.presets]);
  const [open, setOpen] = useState(false);
  const labelId = useId();
  const panelId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const chosenName = chosen === undefined ? p.none : chosen.data.name;

  function close(): void {
    setOpen(false);
    triggerRef.current?.focus();
  }

  function pick(id: string | null): void {
    props.onChoose(id);
    close();
  }

  // On open, put the focus on the chosen option, so the list starts where the person is.
  useEffect(() => {
    if (!open) return;
    const target =
      panelRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]') ??
      panelRef.current?.querySelector<HTMLElement>('button');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: 'nearest' });
  }, [open]);

  function onPanelKey(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }

  return (
    <section className="cat-picker" aria-labelledby={labelId}>
      <div className="cat-row">
        <span id={labelId} className="cat-row__label">
          {p.label}
        </span>
        <button
          ref={triggerRef}
          type="button"
          className="cat-trigger"
          aria-label={p.trigger(chosenName)}
          aria-expanded={open}
          aria-controls={panelId}
          title={chosenName}
          onClick={() => (open ? close() : setOpen(true))}
        >
          <span className="cat-trigger__name">{chosenName}</span>
        </button>
      </div>
      {open ? (
        <div id={panelId} ref={panelRef} className="cat-panel" onKeyDown={onPanelKey}>
          <div className="cat-panel__bar">
            <span className="cat-panel__spacer" />
            <button type="button" className="cat-panel__close" onClick={close}>
              {p.close}
            </button>
          </div>
          <div role="group" aria-label={p.group} className="cat-panel__list">
            <div className="cat-grid">
              <button
                type="button"
                className="cat-option"
                aria-pressed={chosenId === null}
                onClick={() => pick(null)}
              >
                <span className="cat-option__name">{p.none}</span>
              </button>
              {sorted.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="cat-option"
                  aria-pressed={preset.id === chosenId}
                  title={preset.data.name}
                  onClick={() => pick(preset.id)}
                >
                  <span className="cat-option__name">{preset.data.name}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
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
