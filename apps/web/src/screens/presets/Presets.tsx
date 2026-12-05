import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import type { PresetRecord } from '@balance/core';
import { useExpenseScreenContext } from '../../features/expenses/state';
import { deletePreset, livePresets, presetRows } from '../../features/presets';
import { t } from '../../i18n';
import { sortPresets } from './sort';
import '../../styles/compact-list.css';

/** Preset list (F07): saved percent and weight splits, with edit and delete. */
export function Presets() {
  const ctx = useExpenseScreenContext();
  const location = useLocation();
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(
    (location.state as { notice?: string } | null)?.notice ?? null,
  );
  const [failed, setFailed] = useState(false);
  const p = t.presets;

  if (ctx === null) {
    return (
      <section aria-labelledby="screen-title">
        <h1 id="screen-title">{p.title}</h1>
        <p role="status" className="field__hint">
          {p.loading}
        </p>
      </section>
    );
  }

  const presets = sortPresets(livePresets(ctx.state));
  const nameOf = (id: string) => ctx.state.members[id]?.data.name ?? '?';

  function summary(preset: PresetRecord): string {
    return presetRows(preset)
      .map((r) =>
        preset.data.split.method === 'percent'
          ? p.percentRow(nameOf(r.memberId), r.value)
          : p.weightRow(nameOf(r.memberId), r.value),
      )
      .join(', ');
  }

  async function remove(preset: PresetRecord) {
    setFailed(false);
    try {
      await deletePreset({ groupId: ctx?.groupId ?? '', memberId: ctx?.memberId ?? '' }, preset);
      setNotice(p.deleted(preset.data.name));
      setConfirmId(null);
    } catch {
      setFailed(true);
    }
  }

  return (
    <section aria-labelledby="screen-title" className="stack presets">
      <h1 id="screen-title">{p.title}</h1>

      {notice !== null ? (
        <p role="status" className="notice">
          {notice}
        </p>
      ) : null}
      {failed ? (
        <p role="alert" className="notice notice--error">
          {p.errorFailed}
        </p>
      ) : null}

      {presets.length === 0 ? (
        <div className="empty">
          <p>{p.empty}</p>
          <p className="field__hint">{p.emptyHint}</p>
          <Link className="button button--secondary" to="/group/add">
            {p.emptyAction}
          </Link>
        </div>
      ) : (
        <ul className="preset-list compact-list" aria-label={p.listLabel}>
          {presets.map((preset) => (
            <li key={preset.id} className="preset-row">
              <span className="preset-row__main">
                <span className="preset-row__name">{preset.data.name}</span>
                <span className="field__hint">
                  {preset.data.split.method === 'percent' ? p.methodPercent : p.methodWeight}
                </span>
                <span className="preset-row__rows">{summary(preset)}</span>
              </span>
              {confirmId === preset.id ? (
                <div
                  className="stack preset-row__actions"
                  role="group"
                  aria-label={p.confirmDelete(preset.data.name)}
                >
                  <p>{p.confirmDelete(preset.data.name)}</p>
                  <div className="button-row">
                    <button type="button" className="button" onClick={() => void remove(preset)}>
                      {p.confirmYes}
                    </button>
                    <button
                      type="button"
                      className="button button--secondary"
                      onClick={() => setConfirmId(null)}
                    >
                      {p.confirmNo}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="preset-row__actions">
                  <Link
                    className="button button--secondary"
                    to={`/more/presets/${preset.id}`}
                    aria-label={p.edit(preset.data.name)}
                  >
                    {p.editShort}
                  </Link>
                  <button
                    type="button"
                    className="button button--secondary"
                    aria-label={p.remove(preset.data.name)}
                    onClick={() => {
                      setNotice(null);
                      setConfirmId(preset.id);
                    }}
                  >
                    {p.removeShort}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <Link className="button" to="/more/presets/new">
        {p.create}
      </Link>
    </section>
  );
}
