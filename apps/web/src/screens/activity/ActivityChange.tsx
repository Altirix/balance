import '../../styles/activity.css';
import '../../styles/expenses.css';
import { useNavigate, useParams } from '../../app/router';
import { navigateUp } from '../../app/up';
import { PageHeader } from '../../components/PageHeader';
import { useGroupActivity, useOwnDeviceId } from '../../features/activity';
import { t } from '../../i18n';
import { NotFound } from '../NotFound';
import { ChangeCard } from './ChangeCard';
import { linkOf, rowState } from './ActivityRow';
import { useUndoStep } from './UndoStep';

const a = t.activity;

/**
 * One Activity entry's change (board DesktopActivity): beside the list on a wide window, a page
 * of its own on a phone. × or Escape closes it and leaves the list alone, as an expense does.
 */
export function ActivityChange() {
  const { entryKey = '' } = useParams();
  const navigate = useNavigate();
  const { who, model } = useGroupActivity();
  const ownDeviceId = useOwnDeviceId();
  const undo = useUndoStep(model, who);
  if (model === undefined) return null;
  const entry = model.entries.find((e) => e.key === entryKey);
  if (entry === undefined) {
    const back = { to: '/activity', label: a.deleted.back };
    return <NotFound title={a.deleted.notFoundTitle} body={a.deleted.notFoundBody} back={back} />;
  }
  return (
    <section aria-labelledby={entry.target?.kind === 'deleted' ? 'deleted-title' : 'screen-title'}>
      <PageHeader
        title={a.panel.card.title}
        plainTitle
        backTo="/activity"
        backLabel={t.common.back}
      />
      <ChangeCard
        entry={entry}
        timeZone={model.timeZone}
        ownDevice={entry.deviceId !== null && entry.deviceId === ownDeviceId}
        undo={rowState(entry, undo.start).panelUndo}
        link={linkOf(entry.target)}
        onRestored={() => navigateUp(navigate, '/activity')}
      />
      {undo.view}
    </section>
  );
}
