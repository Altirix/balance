import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from '../../app/router';
import { validatePreset, type PresetRecord } from '@balance/core';
import { normalizeLabel, type PresetCreatedPayload } from '@balance/schema';
import { selectableMembers, type MemberOption } from '../../features/expenses/members';
import { useExpenseScreenContext, type ExpenseScreenContext } from '../../features/expenses/state';
import {
  draftFromSplit,
  evaluateSplit,
  newSplitDraft,
  selectMethod,
  toggleIncluded,
  type SplitDraft,
} from '../../features/expenses/split-draft';
import {
  PresetInvalidError,
  createPreset,
  presetNameProblem,
  updatePreset,
} from '../../features/presets';
import { defaultParticipantIds } from '../../features/expenses/members';
import { dateInZone } from '../../group/events';
import { t } from '../../i18n';
import { PageHeader } from '../../components/PageHeader';
import { MemberTools, needsMemberTools } from '../expenses/MemberTools';
import { splitProblem } from '../expenses/messages';
import '../../styles/split.css';
import { presetIssueMessage } from './messages';
import { PresetActions } from './PresetActions';
import {
  NameField,
  presetNameError,
  presetStatusText,
  ShareRows,
  SplitStatus,
  type PresetMethod,
} from './PresetEditorParts';

/** Routes "/more/presets/new" and "/more/presets/:presetId". */
export function PresetEditor() {
  const { presetId } = useParams();
  const ctx = useExpenseScreenContext();
  if (ctx === null) return null;
  if (presetId === undefined || presetId === 'new') return <EditorForm ctx={ctx} />;
  const record = ctx.state.presets[presetId];
  if (record === undefined || record.deleted) {
    return (
      <section aria-labelledby="screen-title" className="stack">
        <PageHeader
          title={t.presets.form.titleEdit}
          backTo="/more/presets"
          backLabel={t.presets.back}
        />
        <p role="alert" className="notice notice--warning">
          {t.presets.form.notFound}
        </p>
      </section>
    );
  }
  return (
    <EditorForm
      key={record.id}
      ctx={ctx}
      preset={{ id: record.id, version: record.version, data: record.data }}
    />
  );
}

interface EditorFormProps {
  ctx: ExpenseScreenContext;
  preset?: { id: string; version: number; data: PresetCreatedPayload };
}

function initialSplit(ctx: ExpenseScreenContext, preset: EditorFormProps['preset']): SplitDraft {
  if (preset) return draftFromSplit(preset.data.split, ctx.currency, {});
  const ids = defaultParticipantIds(ctx.state, dateInZone(ctx.timeZone));
  // New presets are Shares, one each (D50). A saved percent preset opens as Shares too.
  return selectMethod(newSplitDraft(ids), 'weight', { total: null, currency: ctx.currency });
}

/** Create or edit one preset: name and a number of shares for each member (D50). */
function EditorForm({ ctx, preset }: EditorFormProps) {
  const f = t.presets.form;
  const navigate = useNavigate();
  const { state, currency } = ctx;
  const [name, setName] = useState(preset?.data.name ?? '');
  const [split, setSplit] = useState<SplitDraft>(() => initialSplit(ctx, preset));
  const [query, setQuery] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const baseVersion = useRef(preset?.version ?? 0);

  const groupMemberIds = useMemo(() => Object.keys(state.members), [state.members]);
  // Members who are not archived, and anyone already in the preset.
  const members = useMemo<MemberOption[]>(() => {
    const open = selectableMembers(state);
    const extra = (preset?.data.split.inputs.participants ?? [])
      .map((p) => p.member_id as string)
      .filter((id) => !open.some((m) => m.id === id) && state.members[id] !== undefined);
    return [...open, ...extra.map((id) => ({ id, name: state.members[id]?.data.name ?? '?' }))];
  }, [state, preset]);
  const order = useMemo(() => members.map((m) => m.id), [members]);

  const evaluation = useMemo(
    () => evaluateSplit(split, { total: null, refund: false, currency, groupMemberIds }),
    [split, currency, groupMemberIds],
  );

  const method: PresetMethod = split.method === 'weight' ? 'weight' : 'percent';
  const nameProblem = presetNameProblem(name, state, preset?.id ?? null);
  const nameError = presetNameError(nameProblem, attempted, name);
  const splitMessage = splitProblem(evaluation, currency);
  // Without an amount, core checks the split with a probe amount and gives no shares.
  const splitOk =
    evaluation.split !== null &&
    evaluation.error === null &&
    Object.keys(evaluation.fieldErrors).length === 0;
  const valid = nameProblem === null && splitOk && splitMessage === null;

  async function save(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    setFailed(null);
    if (!valid || evaluation.split === null) {
      document.getElementById(nameProblem !== null ? 'preset-name' : 'preset-status')?.focus();
      return;
    }
    if (evaluation.split.method !== 'percent' && evaluation.split.method !== 'weight') return;
    const payload: PresetCreatedPayload = { name: normalizeLabel(name), split: evaluation.split };
    const [issue] = validatePreset(payload, { memberIds: groupMemberIds });
    if (issue !== undefined) {
      setFailed(presetIssueMessage(issue));
      return;
    }
    setBusy(true);
    const who = { groupId: ctx.groupId, memberId: ctx.memberId };
    try {
      if (preset) await updatePreset(who, preset.id, baseVersion.current, payload);
      else await createPreset(who, payload);
      void navigate('/more/presets', {
        replace: true,
        state: { notice: t.presets.saved(payload.name) },
      });
    } catch (error) {
      setFailed(
        error instanceof PresetInvalidError
          ? presetIssueMessage(error.issue)
          : t.common.changeNotSaved,
      );
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="screen-title" className="stack presets">
      <PageHeader
        title={preset ? f.titleEdit : t.common.newPreset}
        backTo="/more/presets"
        backLabel={t.presets.back}
      />

      <form className="stack" onSubmit={(e) => void save(e)} noValidate>
        <NameField value={name} onChange={setName} error={nameError} />

        <h2>{t.common.members}</h2>
        {needsMemberTools(members.length) ? (
          <MemberTools
            query={query}
            onQuery={setQuery}
            onEveryone={() =>
              setSplit(
                order.reduce(
                  (d, id) => (d.included.includes(id) ? d : toggleIncluded(d, id, order)),
                  split,
                ),
              )
            }
            onNoOne={() => setSplit({ ...split, included: [] })}
            selected={split.included.length}
            total={members.length}
          />
        ) : null}
        <ShareRows
          members={members}
          query={query}
          order={order}
          split={split}
          onSplit={setSplit}
          method={method}
          evaluation={evaluation}
        />

        <SplitStatus
          ok={splitMessage === null && splitOk}
          text={presetStatusText(evaluation, splitMessage, splitOk, method, currency)}
        />

        {attempted && !valid ? (
          <p role="alert" className="notice notice--error">
            {f.fixErrors}
          </p>
        ) : null}
        {failed ? (
          <p role="alert" className="notice notice--error">
            {failed}
          </p>
        ) : null}

        <div className="button-row button-row--end">
          <Link className="button button--secondary" to="/more/presets">
            {t.common.cancel}
          </Link>
          <button type="submit" className="button" disabled={busy}>
            {busy ? t.common.saving : t.common.savePreset}
          </button>
        </div>
      </form>
      {preset && ctx.state.presets[preset.id] ? (
        <PresetActions ctx={ctx} preset={ctx.state.presets[preset.id] as PresetRecord} />
      ) : null}
    </section>
  );
}
