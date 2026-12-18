import { useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Link, useNavigate } from '../../app/router';
import { Card, Row, Rows, SelectRow } from '../../components/Card';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { RestoreIcon } from '../../components/icons';
import { LoadingScreen } from '../../components/LoadingScreen';
import { FieldError, Notice } from '../../components/Notice';
import { PageHeader } from '../../components/PageHeader';
import { getDeviceId } from '../../db/identity';
import { formatSigned } from '../../features/currency/format';
import { useHandedFile, useOnHandedFile } from '../../features/data-file';
import { useIsDemoGroup } from '../../features/demo';
import { useExpenseScreenContext, type ExpenseScreenContext } from '../../features/expenses/state';
import {
  EXPORT_PATH,
  backupMembers,
  planReplace,
  replaceGroup,
  suggestBackupChoices,
  type BackupMemberChoice,
  type PreparedImport,
  type ReplacePlan,
  type ReplaceRefusal,
} from '../../features/export';
import { RATE_UNAVAILABLE_CODE } from '../../sync/constants';
import { t } from '../../i18n';
import { check, fileSha256, refusalText, sendPhotos, type BackupPhotos } from './backup-file';
import { PickStep } from './BackupParts';
import '../../styles/export.css';

const s = t.exportData.into;

/** A checked file, with what the plan needs besides the group state. */
interface Checked {
  prepared: PreparedImport;
  photos: BackupPhotos;
  sha256: string;
  deviceId: string;
}

type Phase =
  | { name: 'pick' }
  | { name: 'checking'; handed?: boolean }
  | { name: 'members' }
  | { name: 'check' }
  | { name: 'running'; sent: number; total: number; photos: boolean }
  | { name: 'incomplete'; refused: number; stalled: boolean; code: string | null }
  | { name: 'done'; photoNote: string | null };

const NEW = 'new';
const MEMBER_PREFIX = 'member:';

const valueOf = (choice: BackupMemberChoice | undefined) =>
  choice === undefined || choice.kind === 'new' ? NEW : `${MEMBER_PREFIX}${choice.memberId}`;

/** Sentence for a backup that cannot replace this group's data. */
function replaceRefusalText(code: ReplaceRefusal, prepared: PreparedImport, here: string) {
  if (code === 'currency') return s.errors.currency(prepared.preview.currency, here);
  if (code === 'members') return s.twice;
  return code === 'too-large' ? s.errors.tooLarge : s.errors.replay;
}

/** "the 6 expenses and 2 payments", and "its own category, preset and recurring bill". */
function confirmWords(plan: ReplacePlan) {
  const r = plan.replaced;
  const list = (parts: string[]) =>
    parts.length <= 1
      ? (parts[0] ?? null)
      : s.and(parts.slice(0, -1).join(', '), parts[parts.length - 1] as string);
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

/** The state of the restore steps, and the actions that move them on. */
function useRestore(ctx: ExpenseScreenContext) {
  // A file picked on Your data or dropped on the app is checked at once.
  const handed = useHandedFile();
  const [phase, setPhase] = useState<Phase>(
    handed === null ? { name: 'pick' } : { name: 'checking', handed: true },
  );
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<Checked | null>(null);
  const [choices, setChoices] = useState<Map<string, BackupMemberChoice>>(new Map());
  // The plan that Confirm sends, kept for a retry so the same event IDs go out.
  const sent = useRef<ReplacePlan | null>(null);

  // Planned again when the choices or the group change, until Confirm keeps one.
  const planned = useMemo(() => {
    if (file === null) return null;
    const who = {
      groupId: ctx.groupId,
      memberId: ctx.memberId,
      deviceId: file.deviceId,
      now: new Date(),
    };
    return planReplace(file.prepared, ctx.state, choices, who, file.sha256);
  }, [file, choices, ctx.groupId, ctx.memberId, ctx.state]);

  async function onFile(picked: File, fromHandOff = false) {
    setError(null);
    setPhase({ name: 'checking', handed: fromHandOff });
    try {
      const { result, photos } = await check(picked);
      if (!result.ok) {
        setError(refusalText(result));
        setPhase({ name: 'pick' });
        return;
      }
      const [sha256, deviceId] = await Promise.all([fileSha256(picked), getDeviceId()]);
      sent.current = null;
      setChoices(suggestBackupChoices(backupMembers(result), ctx.state));
      setFile({ prepared: result, photos, sha256, deviceId });
      setPhase({ name: 'members' });
    } catch {
      setError(refusalText({ ok: false, code: 'invalid' }));
      setPhase({ name: 'pick' });
    }
  }

  useOnHandedFile((picked) => onFile(picked, true));

  function another() {
    setFile(null);
    setError(null);
    setPhase({ name: 'pick' });
  }

  async function start(plan: ReplacePlan, photos: BackupPhotos) {
    sent.current = plan;
    const running = (done: number, all: number, onPhotos = false) =>
      setPhase({ name: 'running', sent: done, total: all, photos: onPhotos });
    running(0, plan.before.length + plan.batch.length + plan.after.length);
    try {
      const tally = await replaceGroup(plan, (done, all) => running(done, all));
      if (tally.refused > 0 || tally.waiting > 0) {
        setPhase({ name: 'incomplete', refused: tally.refused, stalled: false, code: tally.code });
        return;
      }
      const photoNote = await sendPhotos(plan, photos, (done, all) => running(done, all, true));
      setPhase({ name: 'done', photoNote });
    } catch {
      setPhase({ name: 'incomplete', refused: 0, stalled: true, code: null });
    }
  }

  const plan = sent.current ?? (planned?.ok === true ? planned.plan : null);
  return {
    phase,
    setPhase,
    error,
    file,
    choices,
    setChoices,
    planned,
    plan,
    onFile,
    another,
    start,
  };
}

function RestoreSteps({ ctx }: { ctx: ExpenseScreenContext }) {
  const r = useRestore(ctx);
  const { phase, file, planned, plan } = r;
  const [confirming, setConfirming] = useState(false);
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
          error={r.error}
          onFile={r.onFile}
        />
      </section>
    );
  }

  const twice = duplicateChoices(r.choices);
  const firstStep = phase.name === 'members';
  return (
    <section aria-labelledby="screen-title" className="export-rows stack">
      {header}
      <p className="import__progress-text">{s.step(firstStep ? 1 : 2)}</p>
      {firstStep ? (
        <MembersStep
          prepared={file.prepared}
          ctx={ctx}
          choices={r.choices}
          twice={twice}
          onChange={(id, choice) => r.setChoices(new Map(r.choices).set(id, choice))}
        />
      ) : (
        <CheckStep
          prepared={file.prepared}
          plan={plan}
          groupName={groupName}
          json={file.photos === null}
        />
      )}
      {planned.ok || planned.code === 'members' ? null : (
        <p role="alert" className="field__error">
          {replaceRefusalText(planned.code, file.prepared, ctx.currency)}
        </p>
      )}
      {firstStep || phase.name === 'check' ? (
        <div className="button-row">
          <button
            ref={firstStep ? undefined : buttonRef}
            type="button"
            className="button"
            disabled={!planned.ok || twice.size > 0}
            onClick={() => (firstStep ? r.setPhase({ name: 'check' }) : setConfirming(true))}
          >
            {firstStep ? s.next : s.replace(groupName)}
          </button>
          <button type="button" className="button button--secondary" onClick={r.another}>
            {t.common.chooseAnotherFile}
          </button>
        </div>
      ) : null}
      {plan === null ? null : (
        <RunStatus phase={phase} onRetry={() => void r.start(plan, file.photos)} />
      )}
      {confirming && plan !== null ? (
        <ConfirmReplace
          plan={plan}
          groupName={groupName}
          returnRef={buttonRef}
          onClose={() => setConfirming(false)}
          onYes={() => {
            setConfirming(false);
            void r.start(plan, file.photos);
          }}
        />
      ) : null}
    </section>
  );
}

/** Progress while the restore runs, or what stopped it with the way on. */
function RunStatus({ phase, onRetry }: { phase: Phase; onRetry: () => void }) {
  const navigate = useNavigate();
  if (phase.name === 'running') {
    return (
      <p role="status" className="field__hint">
        {phase.photos
          ? t.exportData.import.workingPhotos(phase.sent, phase.total)
          : s.working(phase.sent, phase.total)}
      </p>
    );
  }
  if (phase.name !== 'incomplete') return null;
  const why = phase.stalled
    ? s.stalled
    : phase.code === RATE_UNAVAILABLE_CODE
      ? t.exportData.import.refusedRates
      : s.refused(phase.refused);
  return (
    <div className="stack">
      <p role="alert" className="field__error">
        {why}
      </p>
      <div className="button-row">
        {phase.stalled ? (
          <button type="button" className="button" onClick={onRetry}>
            {t.common.tryAgain}
          </button>
        ) : null}
        <button
          type="button"
          className="button button--secondary"
          onClick={() => void navigate('/activity')}
        >
          {s.openActivity}
        </button>
      </div>
    </div>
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

/** Members of the backup that two rows give the same member of this group. */
function duplicateChoices(choices: ReadonlyMap<string, BackupMemberChoice>): Set<string> {
  const byMember = new Map<string, string[]>();
  for (const [id, choice] of choices) {
    if (choice.kind === 'existing') {
      byMember.set(choice.memberId, [...(byMember.get(choice.memberId) ?? []), id]);
    }
  }
  return new Set([...byMember.values()].filter((ids) => ids.length > 1).flat());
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
  const facts: [string, string | number][] = [
    [t.common.groupName, p.groupName],
    [t.common.members, p.memberCount],
    [t.common.expenses, p.expenseCount],
    [t.common.payments, p.paymentCount],
  ];
  if (p.firstDate !== null && p.lastDate !== null) {
    facts.push([t.common.period, i.previewPeriod(p.firstDate, p.lastDate)]);
  }
  const r = plan?.replaced;
  return (
    <>
      <Card id="restore-file-facts" title={i.previewTitle}>
        <Rows>
          {facts.map(([label, value]) => (
            <Row key={label} label={label}>
              {value}
            </Row>
          ))}
        </Rows>
      </Card>
      {r === undefined ? null : (
        <Card id="restore-replaced" title={s.replacedTitle(groupName)}>
          <Rows>
            <Row label={t.common.expenses}>{r.expenses}</Row>
            <Row label={t.common.payments}>{r.payments}</Row>
            <Row label={s.ownCategories}>{r.categories}</Row>
            <Row label={t.common.presets}>{r.presets}</Row>
            <Row label={t.recurring.title}>{r.bills}</Row>
          </Rows>
        </Card>
      )}
      {plan === null ? null : (
        <Card id="restore-balances" title={i.previewBalances}>
          <Rows label={i.previewBalances}>
            {plan.balances.map((row) => (
              <Row key={row.memberId} label={row.name}>
                <span className="split-line__amount">{formatSigned(row.amount, p.currency)}</span>
              </Row>
            ))}
          </Rows>
        </Card>
      )}
      {json ? <p className="notice notice--info">{i.photosNote}</p> : null}
    </>
  );
}

interface MembersStepProps {
  prepared: PreparedImport;
  ctx: ExpenseScreenContext;
  choices: ReadonlyMap<string, BackupMemberChoice>;
  twice: ReadonlySet<string>;
  onChange: (backupId: string, choice: BackupMemberChoice) => void;
}

/** Step 1: each member of the backup becomes a member of this group, or a new one. */
function MembersStep({ prepared, ctx, choices, twice, onChange }: MembersStepProps) {
  const members = backupMembers(prepared);
  const here = Object.values(ctx.state.members);
  const options = [NEW, ...here.map((m) => `${MEMBER_PREFIX}${m.id}`)];
  const names = new Map(here.map((m) => [`${MEMBER_PREFIX}${m.id}`, m.data.name]));
  return (
    <>
      <Card id="restore-members" title={s.matchTitle}>
        <Rows label={s.matchLabel}>
          {members.map((member) => {
            const value = valueOf(choices.get(member.id));
            const takenElsewhere = (option: string) =>
              [...choices].some(([id, c]) => id !== member.id && valueOf(c) === option);
            return (
              <SelectRow
                key={member.id}
                id={`restore-member-${member.id}`}
                label={member.name}
                selectLabel={s.choiceLabel(member.name)}
                value={value}
                options={options}
                name={(option) => {
                  const name = names.get(option);
                  if (name === undefined) return s.optionNew(member.name);
                  return takenElsewhere(option) ? s.optionTaken(name) : name;
                }}
                invalid={twice.has(member.id)}
                onChange={(option) =>
                  onChange(
                    member.id,
                    option === NEW
                      ? { kind: 'new' }
                      : { kind: 'existing', memberId: option.slice(MEMBER_PREFIX.length) },
                  )
                }
              />
            );
          })}
        </Rows>
      </Card>
      <FieldError>{twice.size > 0 && s.twice}</FieldError>
      <p className="field__hint">{s.matchHint}</p>
    </>
  );
}

interface ConfirmProps {
  plan: ReplacePlan;
  groupName: string;
  returnRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onYes: () => void;
}

/** The red sheet before anything is sent: what goes, what stays, and that Activity undoes it. */
function ConfirmReplace({ plan, groupName, returnRef, onClose, onYes }: ConfirmProps) {
  const { what, others } = confirmWords(plan);
  return (
    <ConfirmSheet
      title={s.confirmTitle(groupName)}
      closeLabel={t.common.cancel}
      yes={s.confirmYes}
      yesIcon={<RestoreIcon className="icon" />}
      failed={s.failed}
      onYes={async () => onYes()}
      onClose={onClose}
      returnRef={returnRef}
    >
      <p>{s.confirmBody(groupName, what, others)}</p>
      <p>{s.confirmKeep}</p>
    </ConfirmSheet>
  );
}
