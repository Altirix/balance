import { useNavigate } from '../../app/router';
import { useArrivalNotice } from '../../components/useArrivalNotice';
import type { PresetRecord } from '@balance/core';
import { useExpenseScreenContext } from '../../features/expenses/state';
import { PageHeader } from '../../components/PageHeader';
import { LoadingScreen } from '../../components/LoadingScreen';
import { AddRow, Card, LinkRow, Rows } from '../../components/Card';
import { livePresets, presetRows, sortPresets } from '../../features/presets';
import { t } from '../../i18n';

/**
 * Preset list (F07, sheet 09): a Presets card with a row for each saved split and "New preset" as
 * its last row. A row opens the editor, where Delete is.
 */
export function Presets() {
  const ctx = useExpenseScreenContext();
  const notice = useArrivalNotice();
  const navigate = useNavigate();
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
    <section aria-labelledby="screen-title" className="stack">
      <PageHeader title={t.common.presets} backTo="/more" />

      {notice !== null ? (
        <p role="status" className="notice notice--success">
          {notice}
        </p>
      ) : null}

      <Card id="presets-card-title" title={t.common.presets}>
        <Rows label={p.listLabel}>
          {presets.map((preset) => (
            <LinkRow
              key={preset.id}
              to={`/more/presets/${preset.id}`}
              name={p.edit(preset.data.name)}
              label={preset.data.name}
              sub={summary(preset)}
              value={preset.data.split.method === 'percent' ? p.methodPercent : t.common.shares}
            />
          ))}
          <li>
            <AddRow label={t.common.newPreset} onClick={() => void navigate('/more/presets/new')} />
          </li>
        </Rows>
      </Card>
      <p className="card-hint">{p.hint}</p>
    </section>
  );
}
