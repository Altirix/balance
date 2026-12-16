import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { SplitMethod } from '@balance/schema';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import { formatAmount } from '../../features/expenses/format';
import { initialOf, type MemberOption } from '../../features/expenses/members';
import {
  evaluateSplit,
  selectMethod,
  toggleIncluded,
  type FieldKind,
  type SplitDraft,
  type SplitEvaluation,
} from '../../features/expenses/split-draft';
import { Avatar, MoneyField } from './fields';
import { MemberTools, filterMembers, needsMemberTools } from './MemberTools';
import { splitProblem, splitProgress } from './messages';
import '../../styles/split.css';

const s = t.expenses.split;

interface SplitEditorProps {
  initial: SplitDraft;
  /** Signed total of the expense, or null while the amount is not valid. */
  total: number | null;
  refund: boolean;
  currency: string;
  groupMemberIds: string[];
  /** Members to list, in order: active on the date, plus anyone already in the split. */
  members: MemberOption[];
  payerName: string;
  /** Methods to offer, in tab order. */
  methods: readonly SplitMethod[];
  /** The heading above the member rows. */
  membersHeading: string;
  onApply: (draft: SplitDraft) => void;
  onCancel: () => void;
}

/** The words of a balanced split. */
function balancedText(evaluation: SplitEvaluation, included: number): string {
  if (evaluation.method === 'equal') return s.balancedEqual(included);
  return evaluation.balance.unit === 'percent' ? s.balancedPercent : s.balancedWeight;
}

/** The text of the totals bar: the gap, the problem, or that the split adds up. */
function statusTextOf(
  draft: SplitDraft,
  evaluation: SplitEvaluation,
  problem: string | null,
  total: number | null,
  currency: string,
): string {
  const line = splitProgress(evaluation.balance, total, currency);
  const gap = evaluation.balance.kind === 'short' || evaluation.balance.kind === 'over';
  if (gap && line !== null) return line;
  return problem ?? line ?? balancedText(evaluation, draft.included.length);
}

/**
 * Split editor of a recurring bill: method tabs, member rows with live shares from core, a totals
 * bar, and Apply. Work happens on a copy. Cancel drops it.
 */
export function SplitEditor(props: SplitEditorProps) {
  const { total, refund, currency, members, methods } = props;
  const [draft, setDraft] = useState<SplitDraft>(props.initial);
  const [query, setQuery] = useState('');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const memberOrder = useMemo(() => members.map((m) => m.id), [members]);
  const tools = needsMemberTools(members.length);
  const shown = useMemo(
    () => (tools ? filterMembers(members, query) : members),
    [tools, members, query],
  );

  useEffect(() => headingRef.current?.focus(), []);

  const evaluation = useMemo(
    () => evaluateSplit(draft, { total, refund, currency, groupMemberIds: props.groupMemberIds }),
    [draft, total, refund, currency, props.groupMemberIds],
  );

  const problem =
    total === null ? t.common.enterTheAmountFirst : splitProblem(evaluation, currency);
  const canApply = evaluation.valid && problem === null;

  const chooseMethod = (method: SplitMethod) => {
    setDraft(selectMethod(draft, method, { total, currency }));
  };

  const onTabKey = (event: KeyboardEvent, index: number) => {
    const last = methods.length - 1;
    const targets: Record<string, number> = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    };
    const target = targets[event.key];
    if (target === undefined) return;
    event.preventDefault();
    const method = methods[target] as SplitMethod;
    chooseMethod(method);
    tabRefs.current[method]?.focus();
  };

  const setText = (kind: 'exact' | 'percent' | 'weight', id: string, value: string) =>
    setDraft({ ...draft, [kind]: { ...draft[kind], [id]: value } });

  const apply = () => {
    if (canApply) props.onApply(draft);
  };

  const everyone = () =>
    setDraft(
      memberOrder.reduce(
        (d, id) => (d.included.includes(id) ? d : toggleIncluded(d, id, memberOrder)),
        draft,
      ),
    );
  const noOne = () => setDraft({ ...draft, included: [] });

  const context =
    total === null ? props.payerName : s.context(formatAmount(total, currency), props.payerName);
  const statusText = statusTextOf(draft, evaluation, problem, total, currency);
  const bar =
    problem === null
      ? { className: 'notice--success totals-bar--ok', icon: '✓' }
      : { className: 'notice--error totals-bar--bad', icon: '!' };

  return (
    <section aria-labelledby="split-title" className="split-editor">
      <PageHeader
        title={t.common.split}
        titleId="split-title"
        titleRef={headingRef}
        backLabel={t.common.back}
        onBack={props.onCancel}
      />
      <p className="screen__lead">{context}</p>

      <div role="tablist" aria-label={t.common.splitMethod} className="tabs">
        {methods.map((method, index) => (
          <button
            key={method}
            id={`split-tab-${method}`}
            ref={(el) => {
              tabRefs.current[method] = el;
            }}
            type="button"
            role="tab"
            className="tabs__tab"
            aria-selected={draft.method === method}
            aria-controls="split-panel"
            tabIndex={draft.method === method ? 0 : -1}
            onClick={() => chooseMethod(method)}
            onKeyDown={(e) => onTabKey(e, index)}
          >
            {t.expenses.methods[method]}
          </button>
        ))}
      </div>

      <div
        id="split-panel"
        role="tabpanel"
        aria-labelledby={`split-tab-${draft.method}`}
        className="tabs__panel"
      >
        <h2 className="split-editor__subheading">{props.membersHeading}</h2>
        {tools ? (
          <MemberTools
            query={query}
            onQuery={setQuery}
            onEveryone={everyone}
            onNoOne={noOne}
            selected={draft.included.length}
            total={members.length}
          />
        ) : null}
        {shown.length === 0 ? <p className="member-empty field__hint">{t.common.noMatch}</p> : null}
        <ul className="split-rows" aria-label={t.common.members}>
          {shown.map((m) => (
            <SplitRow
              key={m.id}
              member={m}
              draft={draft}
              evaluation={evaluation}
              currency={currency}
              onToggle={() => setDraft(toggleIncluded(draft, m.id, memberOrder))}
              onText={(kind, value) => setText(kind, m.id, value)}
            />
          ))}
        </ul>
      </div>

      <p className="field__hint">{s.rounding}</p>

      <div className="split-actions" />

      <div className="split-bar">
        <div
          id="split-status"
          role="status"
          aria-label={t.common.totalCheck}
          className={`notice totals-bar ${bar.className}`}
        >
          <span className="totals-bar__icon" aria-hidden="true">
            {bar.icon}
          </span>
          <span>{statusText}</span>
        </div>

        <div className="split-actions__main">
          <button type="button" className="button button--secondary" onClick={props.onCancel}>
            {t.common.cancel}
          </button>
          <button
            type="button"
            className="button"
            disabled={!canApply}
            aria-describedby="split-status"
            onClick={apply}
          >
            {s.apply}
          </button>
        </div>
      </div>
    </section>
  );
}

const FIELD_ERRORS: Partial<Record<FieldKind, string>> = {
  money: s.fieldInvalidMoney,
  percent: s.fieldInvalidPercent,
  weight: s.fieldInvalidWeight,
};

/** Label and unit of a member's field for a method that takes a value per member. */
function fieldOf(kind: 'exact' | 'percent' | 'weight', name: string, currency: string) {
  if (kind === 'exact') return { label: s.exactLabel(name), unit: currency };
  if (kind === 'percent') return { label: s.percentLabel(name), unit: s.unitPercent };
  return { label: s.weightLabel(name), unit: '' };
}

interface SplitRowProps {
  member: MemberOption;
  draft: SplitDraft;
  evaluation: ReturnType<typeof evaluateSplit>;
  currency: string;
  onToggle: () => void;
  onText: (kind: 'exact' | 'percent' | 'weight', value: string) => void;
}

/** One member: in or out of the split, their value for the method, and their share. */
function SplitRow({ member: m, draft, evaluation, currency, onToggle, onText }: SplitRowProps) {
  const included = draft.included.includes(m.id);
  const share = evaluation.shares?.find((x) => x.member_id === m.id);
  const kind = draft.method;
  const amount = share === undefined ? null : formatAmount(share.amount, currency);
  const fieldError = evaluation.fieldErrors[m.id];
  return (
    <li className="split-row">
      <label className="split-row__who">
        <input
          type="checkbox"
          className="split-row__check"
          checked={included}
          aria-label={s.include(m.name)}
          onChange={onToggle}
        />
        <Avatar letter={initialOf(m.name)} />
        <span className="split-row__name" title={m.name}>
          {m.name}
        </span>
      </label>
      {included && kind !== 'equal' && kind !== 'item' ? (
        <div className="split-row__input">
          <MoneyField
            {...fieldOf(kind, m.name, currency)}
            hideLabel
            value={draft[kind][m.id] ?? ''}
            onChange={(value) => onText(kind, value)}
            error={fieldError === undefined ? null : (FIELD_ERRORS[fieldError] ?? null)}
          />
        </div>
      ) : null}
      <span
        className="split-row__share"
        aria-label={amount === null ? undefined : s.shareOf(m.name, amount)}
      >
        {amount !== null && included ? amount : ''}
      </span>
    </li>
  );
}
