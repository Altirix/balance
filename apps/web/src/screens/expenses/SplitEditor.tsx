import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { PresetSplit, SplitMethod } from '@balance/schema';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import { formatAmount } from '../../features/expenses/format';
import { initialOf, type MemberOption } from '../../features/expenses/members';
import {
  EDITOR_METHODS,
  evaluateSplit,
  selectMethod,
  toggleIncluded,
  type SplitDraft,
} from '../../features/expenses/split-draft';
import { Avatar, MoneyField } from './fields';
import { MemberTools, filterMembers, needsMemberTools } from './MemberTools';
import { ItemEditor } from './ItemEditor';
import { SavePresetBox } from '../presets/SavePresetBox';
import {
  BAR_LOOK,
  barStateOf,
  contextOf,
  fieldErrorText,
  fieldOf,
  problemOf,
  statusTextOf,
} from './split-editor-text';
import '../../styles/split.css';

interface SplitEditorProps {
  initial: SplitDraft;
  /** Signed total of the expense, or null while the amount is not valid. */
  total: number | null;
  refund: boolean;
  currency: string;
  groupMemberIds: string[];
  /** Members to list, in order: active on the date, plus anyone already in the split. */
  members: MemberOption[];
  dateLabel: string;
  payerName: string;
  /**
   * Methods to offer, in tab order. Default: Equal, Shares, Exact (D50). A saved item split
   * (from a receipt) adds its Item tab after them.
   */
  methods?: readonly SplitMethod[];
  /** Replaces the heading above the member rows. Default: members active on `dateLabel`. */
  membersHeading?: string;
  /** Apply the split. `receiptTotal` is set for the Item method: it becomes the amount. */
  onApply: (draft: SplitDraft, receiptTotal: number | null) => void;
  onCancel: () => void;
  /**
   * Save the current Percent or Weight split as a preset (F07). Returns an error message, or
   * null when saved. Without it, the editor offers no preset button.
   */
  onSavePreset?: (name: string, split: PresetSplit) => Promise<string | null>;
}

/**
 * Split editor (wireframe wf-split-editor): method tabs, member rows with live shares from core,
 * a totals bar, and Apply. Work happens on a copy. Cancel drops it.
 */
export function SplitEditor(props: SplitEditorProps) {
  const { total, refund, currency, members } = props;
  const s = t.expenses.split;
  const [draft, setDraft] = useState<SplitDraft>(props.initial);
  const [query, setQuery] = useState('');
  // The Item tab shows its problems once the person has changed something in it.
  const [itemTouched, setItemTouched] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const memberOrder = useMemo(() => members.map((m) => m.id), [members]);
  const isItem = draft.method === 'item';
  const methods = useMemo(() => {
    const offered = props.methods ?? EDITOR_METHODS;
    return props.initial.method === 'item' && !offered.includes('item')
      ? [...offered, 'item' as const]
      : offered;
  }, [props.methods, props.initial.method]);
  const tools = needsMemberTools(members.length);
  const shown = useMemo(
    () => (tools ? filterMembers(members, query) : members),
    [tools, members, query],
  );

  useEffect(() => headingRef.current?.focus(), []);

  const evaluation = useMemo(
    () =>
      evaluateSplit(draft, {
        total: isItem ? null : total,
        refund,
        currency,
        groupMemberIds: props.groupMemberIds,
      }),
    [draft, isItem, total, refund, currency, props.groupMemberIds],
  );

  const problem = problemOf(draft, evaluation, total, currency);
  const canApply = evaluation.valid && problem === null;
  const idle = isItem && !itemTouched && !canApply;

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
    if (!canApply) return;
    props.onApply(draft, isItem ? evaluation.receiptTotal : null);
  };

  const everyone = () =>
    setDraft(
      memberOrder.reduce(
        (d, id) => (d.included.includes(id) ? d : toggleIncluded(d, id, memberOrder)),
        draft,
      ),
    );
  const noOne = () => setDraft({ ...draft, included: [] });

  const context = contextOf(evaluation, isItem, total, currency, props.payerName);
  const statusText = statusTextOf(draft, evaluation, problem, idle, total, currency);
  const bar = BAR_LOOK[barStateOf(idle, problem === null && !idle)];

  return (
    <section aria-labelledby="split-title" className="split-editor">
      <PageHeader
        title={s.title}
        titleId="split-title"
        titleRef={headingRef}
        backLabel={t.expenses.common.back}
        onBack={props.onCancel}
      />
      <p className="screen__lead">{context}</p>

      <div role="tablist" aria-label={s.methodTabs} className="tabs">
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
        {isItem ? (
          <ItemEditor
            items={draft.items}
            onChange={(items) => {
              setItemTouched(true);
              setDraft({ ...draft, items });
            }}
            members={members}
            evaluation={evaluation}
            currency={currency}
            refund={refund}
            expenseTotal={total}
          />
        ) : (
          <>
            <h2 className="split-editor__subheading">
              {props.membersHeading ?? s.membersHeading(props.dateLabel)}
            </h2>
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
            {shown.length === 0 ? <p className="member-empty field__hint">{s.noMatch}</p> : null}
            <ul className="split-rows" aria-label={s.membersList}>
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
          </>
        )}
      </div>

      <p className="field__hint">{s.rounding}</p>

      <div className="split-actions">
        {props.onSavePreset !== undefined && isPresetMethod(draft.method) ? (
          <SavePresetBox
            canSave={canApply}
            onSave={(name) => {
              const split = evaluation.split;
              if (split?.method !== 'percent' && split?.method !== 'weight') {
                return Promise.resolve(t.presets.saveAs.unavailable);
              }
              return props.onSavePreset?.(name, split) ?? Promise.resolve(null);
            }}
          />
        ) : null}
      </div>

      <div className="split-bar">
        <div
          id="split-status"
          role="status"
          aria-label={s.totalCheck}
          className={`notice totals-bar ${bar.className}`}
        >
          <span className="totals-bar__icon" aria-hidden="true">
            {bar.icon}
          </span>
          <span>{statusText}</span>
        </div>

        <div className="split-actions__main">
          <button type="button" className="button button--secondary" onClick={props.onCancel}>
            {s.cancel}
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

/** Percent and Weight splits can be saved as a preset (F07). */
function isPresetMethod(method: SplitMethod): boolean {
  return method === 'percent' || method === 'weight';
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
  const s = t.expenses.split;
  const included = draft.included.includes(m.id);
  const share = evaluation.shares?.find((x) => x.member_id === m.id);
  const kind = draft.method;
  const amount = share === undefined ? null : formatAmount(share.amount, currency);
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
            error={fieldErrorText(evaluation.fieldErrors[m.id])}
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
