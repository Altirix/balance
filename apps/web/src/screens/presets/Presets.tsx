import type { ReactNode } from 'react';
import { useNavigate } from '../../app/router';
import { Toast, useToast } from '../../components/Toast';
import { type GroupView, useGroupView } from '../../features/settlements/group-view';
import { PageHeader } from '../../components/PageHeader';
import { LoadingScreen } from '../../components/LoadingScreen';
import { AddRow, LinkRow, List, Rows } from '../../components/Card';
import { IconTile } from '../../components/CategoryTile';
import { BookmarkIcon } from '../../components/icons';
import { livePresets, presetSummary, sortPresets } from '../../features/presets';
import { t } from '../../i18n';

/** A list page of More (presets, recurring bills): one card of rows, then New as its last row. */
export function ListPage(props: {
  title: string;
  loading: string;
  cardId: string;
  listLabel: string;
  newLabel: string;
  newPath: string;
  hint: string;
  rows: (ctx: GroupView) => ReactNode;
  /** More cards under the list. */
  more?: (ctx: GroupView) => ReactNode;
}) {
  const ctx = useGroupView();
  const toast = useToast();
  const navigate = useNavigate();
  if (ctx === null)
    return <LoadingScreen title={props.title} backTo="/more" text={props.loading} />;
  return (
    <section aria-labelledby="screen-title" className="stack">
      <PageHeader title={props.title} backTo="/more" />

      <List id={props.cardId} title={props.title}>
        <Rows label={props.listLabel}>
          {props.rows(ctx)}
          <li>
            <AddRow
              label={props.newLabel}
              onClick={() => {
                navigate(props.newPath).catch(reportError);
              }}
            />
          </li>
        </Rows>
      </List>
      <p className="card-hint">{props.hint}</p>
      {props.more?.(ctx)}
      <Toast message={toast.message} onDone={toast.clear} />
    </section>
  );
}

/** Preset list (F07, sheet 09). A row opens the editor. */
export function Presets() {
  const p = t.presets;
  return (
    <ListPage
      title={t.common.presets}
      loading={p.loading}
      cardId="presets-card-title"
      listLabel={p.listLabel}
      newLabel={t.common.newPreset}
      newPath="/more/presets/new"
      hint={p.hint}
      rows={({ state }) =>
        sortPresets(livePresets(state)).map((preset) => (
          <LinkRow
            key={preset.id}
            lead={<IconTile Icon={BookmarkIcon} />}
            to={`/more/presets/${preset.id}`}
            name={p.edit(preset.data.name)}
            label={preset.data.name}
            sub={presetSummary(preset, (id) => state.members[id]?.data.name ?? '?')}
            value={preset.data.split.method === 'percent' ? p.methodPercent : t.common.shares}
          />
        ))
      }
    />
  );
}
