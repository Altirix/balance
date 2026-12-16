import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { validatePreset, type PresetRecord } from '@balance/core';
import { MAX_PRESET_NAME_LENGTH, normalizeLabel, type PresetCreatedPayload } from '@balance/schema';
import { initialOf, selectableMembers, type MemberOption } from '../../features/expenses/members';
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
import { Avatar, MoneyField } from '../expenses/fields';
import { MemberTools, filterMembers, needsMemberTools } from '../expenses/MemberTools';
import { splitProblem } from '../expenses/messages';
import '../../styles/split.css';
import { presetIssueMessage } from './messages';
import { PresetActions } from './PresetActions';

type PresetMethod = 'percent' | 'weight';
const METHODS: readonly PresetMethod[] = ['percent', 'weight'];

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
  return selectMethod(newSplitDraft(ids), 'percent', { total: null, currency: ctx.currency });
}

/** Create or edit one preset: name, method (percent or weight), and a value for each member. */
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
  const nameError =
    nameProblem === null || (!attempted && name === '')
      ? null
      : nameProblem === 'duplicate'
        ? f.errorDuplicate
        : nameProblem === 'chars'
          ? f.errorChars
          : f.errorName(MAX_PRESET_NAME_LENGTH);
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
          : t.presets.errorFailed,
      );
      setBusy(false);
    }
  }

  const setText = (kind: PresetMethod, id: string, value: string) =>
    setSplit({ ...split, [kind]: { ...split[kind], [id]: value } });

  return (
    <section aria-labelledby="screen-title" className="stack presets">
      <PageHeader
        title={preset ? f.titleEdit : f.titleNew}
        backTo="/more/presets"
        backLabel={t.presets.back}
      />

      <form className="stack" onSubmit={(e) => void save(e)} noValidate>
        <div className="field">
          <label className="field__label" htmlFor="preset-name">
            {f.name}
          </label>
          <input
            id="preset-name"
            className="input"
            value={name}
            autoComplete="off"
            onChange={(e) => setName(e.target.value)}
            aria-invalid={nameError ? true : undefined}
            aria-describedby={`preset-name-hint${nameError ? ' preset-name-error' : ''}`}
          />
          <p id="preset-name-hint" className="field__hint">
            {f.nameHint}
          </p>
          {nameError ? (
            <p id="preset-name-error" className="field__error">
              {nameError}
            </p>
          ) : null}
        </div>

        <fieldset className="fieldset">
          <legend className="fieldset__legend">{f.method}</legend>
          <div className="chip-row">
            {METHODS.map((m) => (
              <label key={m} className="chip chip--choice">
                <input
                  type="radio"
                  className="chip__input"
                  name="preset-method"
                  value={m}
                  checked={method === m}
                  onChange={() =>
                    setSplit(selectMethod({ ...split, method: m }, m, { total: null, currency }))
                  }
                />
                <span className="chip__label">
                  {m === 'percent' ? t.presets.methodPercent : t.presets.methodWeight}
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <h2>{f.membersHeading}</h2>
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
        <ul className="split-rows" aria-label={f.membersList}>
          {(needsMemberTools(members.length) ? filterMembers(members, query) : members).map((m) => {
            const included = split.included.includes(m.id);
            const fieldError = evaluation.fieldErrors[m.id];
            return (
              <li key={m.id} className="split-row">
                <label className="split-row__who">
                  <input
                    type="checkbox"
                    className="split-row__check"
                    checked={included}
                    aria-label={f.include(m.name)}
                    onChange={() => setSplit(toggleIncluded(split, m.id, order))}
                  />
                  <Avatar letter={initialOf(m.name)} />
                  <span className="split-row__name">{m.name}</span>
                </label>
                {included ? (
                  <div className="split-row__input">
                    <MoneyField
                      label={method === 'percent' ? f.percentLabel(m.name) : f.weightLabel(m.name)}
                      hideLabel
                      unit={method === 'percent' ? f.unitPercent : ''}
                      value={split[method][m.id] ?? ''}
                      onChange={(value) => setText(method, m.id, value)}
                      error={
                        fieldError === undefined
                          ? null
                          : method === 'percent'
                            ? f.fieldInvalidPercent
                            : f.fieldInvalidWeight
                      }
                    />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>

        <div
          id="preset-status"
          tabIndex={-1}
          role="status"
          aria-label={t.expenses.split.totalCheck}
          className={`notice totals-bar ${splitMessage === null && splitOk ? 'notice--success totals-bar--ok' : 'notice--error totals-bar--bad'}`}
        >
          <span className="totals-bar__icon" aria-hidden="true">
            {splitMessage === null && splitOk ? '✓' : '!'}
          </span>
          <span>
            {splitMessage ??
              (splitOk
                ? method === 'percent'
                  ? t.expenses.split.balancedPercent
                  : t.expenses.split.balancedWeight
                : f.errorSplit)}
          </span>
        </div>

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
            {f.cancel}
          </Link>
          <button type="submit" className="button" disabled={busy}>
            {busy ? f.saving : f.save}
          </button>
        </div>
      </form>
      {preset && ctx.state.presets[preset.id] ? (
        <PresetActions ctx={ctx} preset={ctx.state.presets[preset.id] as PresetRecord} />
      ) : null}
    </section>
  );
}
