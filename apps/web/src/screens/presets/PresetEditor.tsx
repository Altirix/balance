import { PresetActions } from './PresetActions';
import { type FormEvent, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from '../../app/router';
import { type PresetRecord, validatePreset } from '@balance/core';
import {
  MAX_PRESET_NAME_LENGTH,
  normalizeLabel,
  type PresetCreatedPayload,
  type SplitMethod,
} from '@balance/schema';
import { Card, Rows } from '../../components/Card';
import {
  defaultParticipantIds,
  type MemberOption,
  selectableMembers,
} from '../../features/expenses/members';
import { type ExpenseScreenContext, useExpenseScreenContext } from '../../features/expenses/state';
import {
  draftFromSplit,
  evaluateSplit,
  newSplitDraft,
  selectMethod,
  type SplitDraft,
} from '../../features/expenses/split-draft';
import { addableMembers, splitCounts } from '../../features/expenses/split-people';
import {
  createPreset,
  PresetInvalidError,
  presetIssueMessage,
  presetNameProblem,
  presetSplitOf,
  updatePreset,
} from '../../features/presets';
import { dateInZone } from '../../group/events';
import { memberTones } from '../../group/local';
import { t } from '../../i18n';
import { PageHeader } from '../../components/PageHeader';
import { FieldProblems, problemsOf } from '../../components/FieldRow';
import { TextRow } from '../expenses/DetailsCard';
import { FIELD_IDS } from '../expenses/expense-form-model';
import { splitProblem } from '../expenses/messages';
import { SplitPanel } from '../expenses/SplitPanel';
import { Notice } from '../../components/Notice';
import '../../styles/details-card.css';

/** A preset is Equal (saved as one share each) or Shares (D50). */
const PRESET_METHODS: readonly SplitMethod[] = ['equal', 'weight'];
const NO_ABSENT: ReadonlyMap<string, string | null> = new Map();
const NAME_ID = 'preset-name';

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

/** Members who are not archived, and anyone already in the preset. */
function presetMembers(
  state: ExpenseScreenContext['state'],
  preset: EditorFormProps['preset'],
): MemberOption[] {
  const open = selectableMembers(state);
  const extra = (preset?.data.split.inputs.participants ?? [])
    .map((p) => p.member_id as string)
    .filter((id) => !open.some((m) => m.id === id) && state.members[id] !== undefined);
  return [...open, ...extra.map((id) => ({ id, name: state.members[id]?.data.name ?? '?' }))];
}

function initialSplit(ctx: ExpenseScreenContext, preset: EditorFormProps['preset']): SplitDraft {
  if (preset) return draftFromSplit(preset.data.split, ctx.currency, {});
  const ids = defaultParticipantIds(ctx.state, dateInZone(ctx.timeZone));
  // New presets are Shares, one each (D50). A saved percent preset opens as Shares too.
  return selectMethod(newSplitDraft(ids), 'weight', { total: null, currency: ctx.currency });
}

/**
 * Create or edit one preset (sheet 03): the name in a Details card, then the split card of Add
 * expense on Shares or Equal, with "Add a member". Equal saves as one share each.
 */
function EditorForm({ ctx, preset }: EditorFormProps) {
  const f = t.presets.form;
  const navigate = useNavigate();
  const { state, currency } = ctx;
  const [name, setName] = useState(preset?.data.name ?? '');
  const [split, setSplit] = useState<SplitDraft>(() => initialSplit(ctx, preset));
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const baseVersion = useRef(preset?.version ?? 0);

  const groupMemberIds = useMemo(() => Object.keys(state.members), [state.members]);
  const members = useMemo(() => presetMembers(state, preset), [state, preset]);
  const counts = useMemo(() => splitCounts(state, ctx.memberId), [state, ctx.memberId]);
  const tones = useMemo(() => memberTones(state), [state]);
  const addable = useMemo(
    () => addableMembers(members, split.included, counts),
    [members, split.included, counts],
  );

  const evaluation = useMemo(
    () => evaluateSplit(split, { total: null, refund: false, currency, groupMemberIds }),
    [split, currency, groupMemberIds],
  );

  const nameProblem = presetNameProblem(name, state, preset?.id ?? null);
  const nameError = presetNameError(nameProblem, attempted, name);
  const splitMessage = splitProblem(evaluation, currency);
  // Without an amount, core checks the split with a probe amount and gives no shares.
  const splitOk = evaluation.error === null && Object.keys(evaluation.fieldErrors).length === 0;
  const presetSplit = splitOk ? presetSplitOf(evaluation.split) : null;
  const valid = nameProblem === null && presetSplit !== null && splitMessage === null;

  async function save(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    setFailed(null);
    if (!valid || presetSplit === null) {
      document.getElementById(nameProblem !== null ? NAME_ID : FIELD_IDS.split)?.focus();
      return;
    }
    const payload: PresetCreatedPayload = { name: normalizeLabel(name), split: presetSplit };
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
    <section aria-labelledby="screen-title" className="stack">
      <PageHeader
        title={preset ? f.titleEdit : t.common.newPreset}
        backTo="/more/presets"
        backLabel={t.presets.back}
      />

      <form className="stack" onSubmit={(e) => void save(e)} noValidate>
        <Card id="preset-details-title" title={t.expenses.form.details}>
          <Rows>
            <TextRow
              id={NAME_ID}
              label={t.common.name}
              value={name}
              maxLength={MAX_PRESET_NAME_LENGTH}
              placeholder={f.nameHint}
              ask={t.common.ask.name}
              error={nameError}
              onChange={setName}
            />
          </Rows>
        </Card>
        <FieldProblems problems={problemsOf([{ id: NAME_ID, value: name, error: nameError }])} />

        <SplitPanel
          split={split}
          evaluation={evaluation}
          total={null}
          currency={currency}
          members={members}
          addable={addable}
          counts={counts}
          tones={tones}
          absent={NO_ABSENT}
          methods={PRESET_METHODS}
          error={splitMessage}
          onChange={setSplit}
        />

        <Notice tone="error" role="alert">
          {attempted && !valid && f.fixErrors}
        </Notice>
        <Notice tone="error" role="alert">
          {failed}
        </Notice>

        <button type="submit" className="button button--block" disabled={busy}>
          {busy ? t.common.saving : t.common.savePreset}
        </button>
      </form>
      {preset && ctx.state.presets[preset.id] ? (
        <PresetActions ctx={ctx} preset={ctx.state.presets[preset.id] as PresetRecord} />
      ) : null}
    </section>
  );
}

/** The name error; an empty name shows none until a save attempt. */
function presetNameError(
  problem: ReturnType<typeof presetNameProblem>,
  attempted: boolean,
  name: string,
): string | null {
  const f = t.presets.form;
  if (problem === null || (!attempted && name === '')) return null;
  if (problem === 'duplicate') return f.errorDuplicate;
  return problem === 'chars' ? f.errorChars : f.errorName(MAX_PRESET_NAME_LENGTH);
}
