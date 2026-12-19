import { PresetActions } from './PresetActions';
import { SaveRow } from '../../components/SaveRow';
import { useSubmit } from '../../features/layout/submit';
import { useRef, useState } from 'react';
import { useNavigate, useParams } from '../../app/router';
import { validatePreset } from '@balance/core';
import {
  MAX_PRESET_NAME_LENGTH,
  normalizeLabel,
  type PresetCreatedPayload,
  type SplitMethod,
} from '@balance/schema';
import { Card, Rows } from '../../components/Card';
import { defaultParticipantIds } from '../../features/expenses/members';
import { type ExpenseScreenContext, useExpenseScreenContext } from '../../features/expenses/state';
import {
  draftFromSplit,
  evaluateSplit,
  newSplitDraft,
  selectMethod,
  type SplitDraft,
} from '../../features/expenses/split-draft';
import { addableMembers } from '../../features/expenses/split-people';
import {
  presetIssueMessage,
  presetNameProblem,
  presetPeople,
  presetSaveError,
  presetSplitOf,
  savePreset,
} from '../../features/presets';
import { dateInZone } from '../../group/events';
import { t } from '../../i18n';
import { PageHeader } from '../../components/PageHeader';
import { FieldProblems, problemsOf } from '../../components/FieldRow';
import { TextRow } from '../../components/form/DetailsCard';
import { FIELD_IDS } from '../../components/form/field-ids';
import { splitProblem } from '../../components/form/messages';
import { SplitPanel } from '../../components/form/SplitPanel';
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
        <Notice tone="warning" role="alert">
          {t.presets.form.notFound}
        </Notice>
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

/**
 * Create or edit one preset (sheet 03): the name in a Details card, then the split card of Add
 * expense on Shares or Equal, with "Add a member". Equal saves as one share each.
 */
function EditorForm({ ctx, preset }: EditorFormProps) {
  const f = t.presets.form;
  const navigate = useNavigate();
  const { state, currency } = ctx;
  const stored = preset === undefined ? undefined : state.presets[preset.id];
  const [name, setName] = useState(preset?.data.name ?? '');
  const [split, setSplit] = useState<SplitDraft>(() => initialSplit(ctx, preset));
  // An edit saves against the version the editor opened with, so a change from elsewhere conflicts.
  const opened = useRef(
    preset === undefined ? undefined : { id: preset.id, version: preset.version },
  );

  const groupMemberIds = Object.keys(state.members);
  const { members, counts, tones } = presetPeople(state, ctx.memberId, preset);
  const addable = addableMembers(members, split.included, counts);
  const evaluation = evaluateSplit(split, { total: null, refund: false, currency, groupMemberIds });

  const nameProblem = presetNameProblem(name, state, preset?.id ?? null);
  const splitMessage = splitProblem(evaluation, currency);
  // Without an amount, core checks the split with a probe amount and gives no shares.
  const splitOk = evaluation.error === null && Object.keys(evaluation.fieldErrors).length === 0;
  const presetSplit = splitOk ? presetSplitOf(evaluation.split) : null;
  const valid = nameProblem === null && presetSplit !== null && splitMessage === null;

  const saving = useSubmit(presetSaveError, () => {
    if (!valid || presetSplit === null) return nameProblem !== null ? NAME_ID : FIELD_IDS.split;
    const payload: PresetCreatedPayload = { name: normalizeLabel(name), split: presetSplit };
    return async () => {
      const [issue] = validatePreset(payload, { memberIds: groupMemberIds });
      if (issue !== undefined) return presetIssueMessage(issue);
      await savePreset({ groupId: ctx.groupId, memberId: ctx.memberId }, opened.current, payload);
      await navigate('/more/presets', {
        replace: true,
        state: { notice: t.presets.saved(payload.name) },
      });
      return undefined;
    };
  });
  const { attempted } = saving;
  const nameError = presetNameError(nameProblem, attempted, name);

  return (
    <section aria-labelledby="screen-title" className="stack">
      <PageHeader
        title={preset ? f.titleEdit : t.common.newPreset}
        backTo="/more/presets"
        backLabel={t.presets.back}
      />

      <form className="stack" onSubmit={saving.onSubmit} noValidate>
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

        <SaveRow
          fixErrors={attempted && !valid ? f.fixErrors : null}
          problem={saving.problem}
          busy={saving.busy}
          label={t.common.savePreset}
        />
      </form>
      {stored === undefined ? null : <PresetActions ctx={ctx} preset={stored} />}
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
