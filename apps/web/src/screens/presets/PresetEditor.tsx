import { PresetActions } from './PresetActions';
import { type FormEvent, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from '../../app/router';
import { type PresetRecord, validatePreset } from '@balance/core';
import { MAX_PRESET_NAME_LENGTH, normalizeLabel, type PresetCreatedPayload } from '@balance/schema';
import {
  defaultParticipantIds,
  initialOf,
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
  toggleIncluded,
} from '../../features/expenses/split-draft';
import {
  createPreset,
  PresetInvalidError,
  presetIssueMessage,
  presetNameProblem,
  updatePreset,
} from '../../features/presets';
import { dateInZone } from '../../group/events';
import { t } from '../../i18n';
import { PageHeader } from '../../components/PageHeader';
import { filterMembers, MemberTools, needsMemberTools } from '../expenses/MemberTools';
import { splitProblem, splitProgress } from '../expenses/messages';
import { Field } from '../../components/Field';
import { Avatar, MoneyField } from '../expenses/fields';

import '../../styles/split.css';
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

type PresetMethod = 'percent' | 'weight';
type Evaluation = ReturnType<typeof evaluateSplit>;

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

/** The status line: what is short or over, the split problem, or that the split adds up. */
function presetStatusText(
  evaluation: Evaluation,
  splitMessage: string | null,
  splitOk: boolean,
  method: PresetMethod,
  currency: string,
): string {
  const kind = evaluation.balance.kind;
  const progress =
    kind === 'short' || kind === 'over' ? splitProgress(evaluation.balance, null, currency) : null;
  if (progress !== null) return progress;
  if (splitMessage !== null) return splitMessage;
  if (!splitOk) return t.presets.form.errorSplit;
  if (method !== 'percent') return t.expenses.split.balancedWeight;
  return splitProgress(evaluation.balance, null, currency) ?? t.expenses.split.balancedPercent;
}

interface NameFieldProps {
  value: string;
  onChange: (value: string) => void;
  error: string | null;
}

function NameField({ value, onChange, error }: NameFieldProps) {
  const f = t.presets.form;
  return (
    <Field id="preset-name" label={t.common.name} hint={f.nameHint} error={error}>
      {(aria) => (
        <input
          id="preset-name"
          className="input"
          value={value}
          autoComplete="off"
          onChange={(e) => onChange(e.target.value)}
          {...aria}
        />
      )}
    </Field>
  );
}

interface ShareRowsProps {
  members: MemberOption[];
  query: string;
  order: string[];
  split: SplitDraft;
  onSplit: (split: SplitDraft) => void;
  method: PresetMethod;
  evaluation: Evaluation;
}

/** One row per member: include them, and their percent or number of shares. */
function ShareRows({ members, query, order, split, onSplit, method, evaluation }: ShareRowsProps) {
  const f = t.presets.form;
  const shown = needsMemberTools(members.length) ? filterMembers(members, query) : members;
  const percent = method === 'percent';
  return (
    <ul className="split-rows" aria-label={f.membersList}>
      {shown.map((m) => {
        const included = split.included.includes(m.id);
        const invalid = evaluation.fieldErrors[m.id] !== undefined;
        return (
          <li key={m.id} className="split-row">
            <label className="split-row__who">
              <input
                type="checkbox"
                className="split-row__check"
                checked={included}
                aria-label={f.include(m.name)}
                onChange={() => onSplit(toggleIncluded(split, m.id, order))}
              />
              <Avatar letter={initialOf(m.name)} />
              <span className="split-row__name">{m.name}</span>
            </label>
            {included ? (
              <div className="split-row__input">
                <MoneyField
                  label={percent ? f.percentLabel(m.name) : f.weightLabel(m.name)}
                  hideLabel
                  unit={percent ? f.unitPercent : ''}
                  value={split[method][m.id] ?? ''}
                  onChange={(value) =>
                    onSplit({ ...split, [method]: { ...split[method], [m.id]: value } })
                  }
                  error={invalidText(invalid, percent)}
                />
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function invalidText(invalid: boolean, percent: boolean): string | null {
  const f = t.presets.form;
  if (!invalid) return null;
  return percent ? f.fieldInvalidPercent : f.fieldInvalidWeight;
}

/** The totals bar: green with a tick when the split is fine, red with "!" otherwise. */
function SplitStatus({ ok, text }: { ok: boolean; text: string }) {
  return (
    <div
      id="preset-status"
      tabIndex={-1}
      role="status"
      aria-label={t.common.totalCheck}
      className={`notice totals-bar ${ok ? 'notice--success totals-bar--ok' : 'notice--error totals-bar--bad'}`}
    >
      <span className="totals-bar__icon" aria-hidden="true">
        {ok ? '✓' : '!'}
      </span>
      <span>{text}</span>
    </div>
  );
}
