import { ManageCard } from './PresetActions';
import { live, useRecord } from '../RecordPage';
import { SaveRow } from '../../components/SaveRow';
import { useSubmit } from '../../components/useSubmit';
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
import { defaultParticipantIds } from '../../features/expenses/data';
import type { GroupView } from '../../features/settlements/group-view';
import {
  addableMembers,
  draftFromSplit,
  evaluateSplit,
  newSplitDraft,
  selectMethod,
  type SplitDraft,
  splitPanel,
} from '../../features/expenses/split';
import {
  presetIssueMessage,
  presetNameProblem,
  presetPeople,
  presetSaveError,
  deletePreset,
  presetSplitOf,
  savePreset,
} from '../../features/presets';
import { t } from '../../i18n';
import { PageHeader } from '../../components/PageHeader';
import { FieldProblems, problemsOf } from '../../components/FieldRow';
import { TextRow } from '../../components/form/DetailsCard';
import { FIELD_IDS } from '../../components/form/field-ids';
import { presetNameMessage, splitProblem } from '../../components/form/messages';
import { SplitPanel } from '../../components/form/SplitPanel';
import '../../styles/details-card.css';

/** A preset is Equal (saved as one share each) or Shares (D50). */
const PRESET_METHODS: readonly SplitMethod[] = ['equal', 'weight'];
const NO_ABSENT: ReadonlyMap<string, string | null> = new Map();
const NAME_ID = 'preset-name';

/** Routes "/more/presets/new" and "/more/presets/:presetId". */
export function PresetEditor() {
  const { presetId = 'new' } = useParams();
  const { form, back } = t.presets;
  const found = useRecord((g) => (presetId === 'new' ? 'new' : live(g.state.presets[presetId])), {
    body: form.notFound,
    back: { to: '/more/presets', label: back },
  });
  if (found.page !== undefined) return found.page;
  const { g: ctx, record } = found;
  if (record === 'new') return <EditorForm ctx={ctx} />;
  return (
    <EditorForm
      key={record.id}
      ctx={ctx}
      preset={{ id: record.id, version: record.version, data: record.data }}
    />
  );
}

interface EditorFormProps {
  ctx: GroupView;
  preset?: { id: string; version: number; data: PresetCreatedPayload };
}

function initialSplit(ctx: GroupView, preset: EditorFormProps['preset']): SplitDraft {
  if (preset) return draftFromSplit(preset.data.split, ctx.currency, {});
  const ids = defaultParticipantIds(ctx.state, ctx.today);
  // New presets are Shares, one each (D50). A saved percent preset opens as Shares too.
  return selectMethod(newSplitDraft(ids), 'weight', { total: null, currency: ctx.currency });
}

/** Create or edit one preset (sheet 03): a name and the split card on Shares or Equal. */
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
      await savePreset(ctx.who, opened.current, payload);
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
          {...splitPanel(split, members, { total: null, currency }, setSplit)}
          evaluation={evaluation}
          members={members}
          addable={addable}
          counts={counts}
          tones={tones}
          absent={NO_ABSENT}
          methods={PRESET_METHODS}
          error={splitMessage}
        />

        {stored === undefined ? null : (
          <ManageCard
            id="preset-actions-title"
            title={t.presets.manage}
            name={stored.data.name}
            removeName={t.presets.remove(stored.data.name)}
            confirm={{
              title: t.presets.confirmTitle,
              yes: t.presets.confirmYes,
              body: t.presets.confirmBody,
            }}
            onDelete={async () => {
              await deletePreset(ctx.who, stored);
              const notice = t.presets.deleted(stored.data.name);
              await navigate('/more/presets', { replace: true, state: { notice } });
            }}
          />
        )}

        <SaveRow
          summary={
            split.included.length === 0
              ? t.sheets.expense.noPeople
              : t.expenses.detail.splitLine(t.expenses.methods[split.method], split.included.length)
          }
          problem={saving.problem ?? (attempted && !valid ? f.fixErrors : null)}
          busy={saving.busy}
          label={t.common.savePreset}
        />
      </form>
    </section>
  );
}

/** An empty name shows no error until a save attempt. */
function presetNameError(
  problem: ReturnType<typeof presetNameProblem>,
  attempted: boolean,
  name: string,
): string | null {
  if (problem === null || (!attempted && name === '')) return null;
  return presetNameMessage(problem);
}
