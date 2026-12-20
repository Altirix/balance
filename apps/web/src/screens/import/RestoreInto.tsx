import { useRef, type ReactNode, type RefObject } from 'react';
import { mappedTwice } from '@balance/core';
import { inBackground } from '../../app/background';
import { Link, useNavigate } from '../../app/router';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import {
  BookmarkIcon,
  CalendarIcon,
  ReceiptIcon,
  RepeatIcon,
  RestoreIcon,
  SwapIcon,
  TagIcon,
  UsersIcon,
} from '../../components/icons';
import { LoadingScreen } from '../../components/LoadingScreen';
import { FieldError, Notice } from '../../components/Notice';
import { PageHeader } from '../../components/PageHeader';
import { useHandedFile, useOnHandedFile } from '../../features/data-file';
import { useIsDemoGroup } from '../../features/demo';
import { useExpenseScreenContext, type ExpenseScreenContext } from '../../features/expenses/data';
import { EXPORT_PATH } from '../../features/export/constants';
import {
  RestoreIntoGroup,
  backupMembers,
  restoreStoppedText,
  type PreparedImport,
  type ReplacePlan,
  type ReplaceRefusal,
  type RestoreIntoPhase,
} from '../../features/import';
import { t } from '../../i18n';
import { useOwned, useView } from '../../state/store';
import {
  BalancesAfterCard,
  FactsCard,
  PickStep,
  RestoreProgress,
  RestoreStopped,
  type Fact,
} from './BackupParts';
import { MembersStep } from './MembersStep';
import '../../styles/import.css';
import '../../styles/export.css';

const s = t.exportData.into;

function replaceRefusalText(code: ReplaceRefusal, prepared: PreparedImport, here: string) {
  if (code === 'currency') return s.errors.currency(prepared.preview.currency, here);
  if (code === 'members') return s.members.twice;
  return code === 'too-large' ? s.errors.tooLarge : s.errors.replay;
}

/** "the 6 expenses and 2 payments", and "its own category, preset and recurring bill". */
function confirmWords(plan: ReplacePlan) {
  const r = plan.replaced;
  const list = (parts: string[]) => {
    const last = parts.at(-1);
    if (last === undefined) return null;
    return parts.length === 1 ? last : s.and(parts.slice(0, -1).join(', '), last);
  };
  const what = list([
    ...(r.expenses > 0 ? [s.expenses(r.expenses)] : []),
    ...(r.payments > 0 ? [s.payments(r.payments)] : []),
  ]);
  const own = list([
    ...(r.categories > 0 ? [s.categories(r.categories)] : []),
    ...(r.presets > 0 ? [s.presets(r.presets)] : []),
    ...(r.bills > 0 ? [s.bills(r.bills)] : []),
  ]);
  return { what: what ?? s.nothingNow, others: own === null ? null : s.its(own) };
}

/**
 * Restore a backup into the group that is open (the person's pick "Replace, can be undone").
 * Step 1 matches the backup's members to this group's. Step 2 shows what the file holds, what it
 * replaces here and the balances after, with the names picked in step 1. The red sheet confirms, then the deletes, the
 * batch and the archives go out through the outbox, and the photos of a ZIP after them. Activity
 * shows the restore as one entry whose undo brings this group's data back.
 */
export function RestoreInto() {
  const ctx = useExpenseScreenContext();
  const demo = useIsDemoGroup();
  if (ctx === null) {
    return (
      <LoadingScreen
        title={t.common.restoreABackup}
        backTo={EXPORT_PATH}
        backLabel={t.common.backToYourData}
        className="export-rows stack"
        text={t.exportData.screen.loading}
      />
    );
  }
  if (demo) {
    return (
      <section aria-labelledby="screen-title" className="export-rows stack">
        <PageHeader
          title={t.common.restoreABackup}
          backTo={EXPORT_PATH}
          backLabel={t.common.backToYourData}
        />
        <p role="status" className="notice notice--info">
          {t.demo.refused.restore}
        </p>
      </section>
    );
  }
  return <RestoreSteps ctx={ctx} />;
}

/** One visit of the restore steps: the file, the member matches, and the run. */
function useRestore(ctx: ExpenseScreenContext) {
  // A file picked on Your data or dropped on the app is checked at once.
  const handed = useHandedFile() !== null;
  const restore = useOwned(() => new RestoreIntoGroup(ctx, handed));
  restore.context = ctx;
  const view = useView(restore);
  useOnHandedFile(restore.pickHanded);
  return { restore, view, planned: restore.planned(), plan: restore.plan() };
}

function RestoreSteps({ ctx }: { ctx: ExpenseScreenContext }) {
  const { restore, view, planned, plan } = useRestore(ctx);
  const { phase, file, mapping } = view;
  const buttonRef = useRef<HTMLButtonElement>(null);
  const groupName = ctx.state.group?.data.name ?? '';
  const header = (
    <PageHeader
      title={t.common.restoreABackup}
      backTo={EXPORT_PATH}
      backLabel={t.common.backToYourData}
    />
  );

  if (phase.name === 'done') {
    return <DoneStep header={header} groupName={groupName} photoNote={phase.photoNote} />;
  }
  if (file === null || planned === null) {
    return (
      <section aria-labelledby="screen-title" className="export-rows stack">
        {header}
        <PickStep
          intro={s.intro}
          quiet={phase.name === 'checking' && phase.handed === true}
          checking={phase.name === 'checking'}
          error={view.error}
          onFile={restore.pickFile}
        />
      </section>
    );
  }

  const twice = mappedTwice(mapping);
  const firstStep = phase.name === 'members';
  return (
    <section aria-labelledby="screen-title" className="export-rows stack">
      {header}
      <p className="import__progress-text">{s.step(firstStep ? 1 : 2)}</p>
      {firstStep ? (
        <MembersStep
          id="restore-members"
          title={s.members.title}
          members={backupMembers(file.prepared).map((m) => ({
            name: m.name,
            rowId: `restore-member-${m.id}`,
          }))}
          mapping={mapping}
          existing={Object.values(ctx.state.members).map((m) => ({ id: m.id, name: m.data.name }))}
          words={s.members}
          onChange={restore.choose}
        />
      ) : (
        <CheckStep
          prepared={file.prepared}
          plan={plan}
          groupName={groupName}
          json={file.photos === null}
        />
      )}
      <FieldError>
        {!planned.ok &&
          planned.code !== 'members' &&
          replaceRefusalText(planned.code, file.prepared, ctx.currency)}
      </FieldError>
      {firstStep || phase.name === 'check' ? (
        <div className="button-row">
          <button
            ref={firstStep ? undefined : buttonRef}
            type="button"
            className="button"
            disabled={!planned.ok || twice.size > 0}
            onClick={() => (firstStep ? restore.next() : restore.confirm(true))}
          >
            {firstStep ? s.next : s.replace(groupName)}
          </button>
          <button type="button" className="button button--secondary" onClick={restore.another}>
            {t.common.chooseAnotherFile}
          </button>
        </div>
      ) : null}
      {plan === null ? null : <RunStatus phase={phase} onRetry={restore.start} />}
      {view.confirming && plan !== null ? (
        <ConfirmReplace plan={plan} groupName={groupName} returnRef={buttonRef} restore={restore} />
      ) : null}
    </section>
  );
}

/** Progress while the restore runs, or what stopped it with the way on. */
function RunStatus({ phase, onRetry }: { phase: RestoreIntoPhase; onRetry: () => void }) {
  const navigate = useNavigate();
  if (phase.name === 'running') {
    const { sent, total, photos } = phase;
    return <RestoreProgress sent={sent} total={total} photos={photos} working={s.working} />;
  }
  if (phase.name !== 'incomplete') return null;
  return (
    <RestoreStopped
      why={restoreStoppedText(phase, s)}
      stalled={phase.stalled}
      onRetry={onRetry}
      other={{ label: s.openActivity, onClick: () => inBackground(navigate('/activity')) }}
    />
  );
}

interface DoneProps {
  header: ReactNode;
  groupName: string;
  photoNote: string | null;
}

/** The restore went out: where to undo it, and the way back. */
function DoneStep({ header, groupName, photoNote }: DoneProps) {
  return (
    <section aria-labelledby="screen-title" className="export-rows stack">
      {header}
      <h2 className="import__step-title">{s.doneTitle}</h2>
      <p role="status">{s.doneBody(groupName)}</p>
      <Notice tone="warning" role="status">
        {photoNote}
      </Notice>
      <div className="button-row">
        <Link to="/activity" className="button">
          {s.openActivity}
        </Link>
        <Link to={EXPORT_PATH} className="button button--secondary">
          {t.common.backToYourData}
        </Link>
      </div>
    </section>
  );
}

interface CheckStepProps {
  prepared: PreparedImport;
  plan: ReplacePlan | null;
  groupName: string;
  /** A JSON file: its photos come back as details only. */
  json: boolean;
}

/** Step 2: what the file holds, what it replaces here, and the balances after. */
function CheckStep({ prepared, plan, groupName, json }: CheckStepProps) {
  const p = prepared.preview;
  const i = t.exportData.import;
  const facts: Fact[] = [
    [null, t.common.groupName, p.groupName],
    [UsersIcon, t.common.members, p.memberCount],
    [ReceiptIcon, t.common.expenses, p.expenseCount],
    [SwapIcon, t.common.payments, p.paymentCount],
  ];
  if (p.firstDate !== null && p.lastDate !== null) {
    facts.push([CalendarIcon, t.common.period, i.previewPeriod(p.firstDate, p.lastDate)]);
  }
  const r = plan?.replaced;
  return (
    <>
      <FactsCard id="restore-file-facts" title={i.previewTitle} facts={facts} />
      {r === undefined ? null : (
        <FactsCard
          id="restore-replaced"
          title={s.replacedTitle(groupName)}
          facts={[
            [ReceiptIcon, t.common.expenses, r.expenses],
            [SwapIcon, t.common.payments, r.payments],
            [TagIcon, s.ownCategories, r.categories],
            [BookmarkIcon, t.common.presets, r.presets],
            [RepeatIcon, t.recurring.title, r.bills],
          ]}
        />
      )}
      {plan === null ? null : (
        <BalancesAfterCard title={i.previewBalances} currency={p.currency} rows={plan.balances} />
      )}
      {json ? <p className="notice notice--info">{i.photosNote}</p> : null}
    </>
  );
}

interface ConfirmProps {
  plan: ReplacePlan;
  groupName: string;
  returnRef: RefObject<HTMLButtonElement | null>;
  restore: RestoreIntoGroup;
}

/** The red sheet before anything is sent: what goes, what stays, and that Activity undoes it. */
function ConfirmReplace({ plan, groupName, returnRef, restore }: ConfirmProps) {
  const { what, others } = confirmWords(plan);
  return (
    <ConfirmSheet
      title={s.confirmTitle(groupName)}
      closeLabel={t.common.cancel}
      yes={s.confirmYes}
      yesIcon={<RestoreIcon className="icon" />}
      failed={s.failed}
      onYes={async () => restore.start()}
      onClose={() => restore.confirm(false)}
      returnRef={returnRef}
    >
      <p>{s.confirmBody(groupName, what, others)}</p>
      <p>{s.confirmKeep}</p>
    </ConfirmSheet>
  );
}
