import { Link } from 'react-router-dom';
import { useArrivalNotice } from '../../components/useArrivalNotice';
import type { PresetRecord } from '@balance/core';
import { useExpenseScreenContext } from '../../features/expenses/state';
import { PageHeader } from '../../components/PageHeader';
import { LoadingScreen } from '../../components/LoadingScreen';
import { ChildLink } from '../../components/ChildLink';
import { livePresets, presetRows } from '../../features/presets';
import { t } from '../../i18n';
import { sortPresets } from './sort';
import '../../styles/compact-list.css';

/** Preset list (F07): saved percent and weight splits. A row opens the editor, where Delete is. */
export function Presets() {
  const ctx = useExpenseScreenContext();
  const notice = useArrivalNotice();
  const p = t.presets;

  if (ctx === null) {
    return <LoadingScreen title={t.common.presets} backTo="/more" text={p.loading} />;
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

  return (
    <section aria-labelledby="screen-title" className="stack presets">
      <PageHeader title={t.common.presets} backTo="/more" />

      <Link className="button" to="/more/presets/new">
        {t.common.newPreset}
      </Link>

      {notice !== null ? (
        <p role="status" className="notice notice--success">
          {notice}
        </p>
      ) : null}

      {presets.length === 0 ? (
        <div className="empty-state">
          <p className="empty-state__title">{p.empty}</p>
          <p className="field__hint">{p.emptyHint}</p>
          <ChildLink className="button button--secondary" to="/group/add">
            {p.emptyAction}
          </ChildLink>
        </div>
      ) : (
        <ul className="bill-list" aria-label={p.listLabel}>
          {presets.map((preset) => (
            <li key={preset.id}>
              <Link
                className="bill-link"
                to={`/more/presets/${preset.id}`}
                aria-label={p.edit(preset.data.name)}
              >
                <span className="bill-link__title" title={preset.data.name}>
                  {preset.data.name}
                </span>
                <span className="bill-link__amount">
                  {preset.data.split.method === 'percent' ? p.methodPercent : t.common.shares}
                </span>
                <span className="bill-link__meta">{summary(preset)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
