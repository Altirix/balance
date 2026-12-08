import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { SPLIT_METHODS, type PresetSplit, type SplitMethod } from '@balance/schema';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import { formatAmount } from '../../features/expenses/format';
import { formatScaled } from '../../features/expenses/money-input';
import { initialOf, type MemberOption } from '../../features/expenses/members';
import {
  evaluateSplit,
  itemNameProblem,
  selectMethod,
  toggleIncluded,
  type SplitDraft,
} from '../../features/expenses/split-draft';
import { Avatar, MoneyField } from './fields';
import { MemberTools, filterMembers, needsMemberTools } from './MemberTools';
import { ItemEditor } from './ItemEditor';
import { SavePresetBox } from '../presets/SavePresetBox';
import { itemNameMessage, splitProblem } from './messages';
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
  /** Methods to offer, in tab order. Default: all of them. A recurring bill has no Item. */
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
  const methods = props.methods ?? SPLIT_METHODS;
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

  const needAmount = !isItem && total === null;
  const badName = isItem
    ? draft.items.lines.map((l) => itemNameProblem(l.name)).find((p) => p !== null)
    : undefined;
  const problem = needAmount
    ? s.needAmount
    : (splitProblem(evaluation, currency) ?? (badName ? itemNameMessage(badName) : null));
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

  // With no item yet the receipt total is 0: show the amount of the expense instead.
  const hasReceipt = isItem && evaluation.receiptTotal !== null && evaluation.receiptTotal > 0;
  const context = hasReceipt
    ? s.receiptContext(formatAmount(evaluation.receiptTotal ?? 0, currency))
    : total === null
      ? props.payerName
      : s.context(formatAmount(total, currency), props.payerName);

  // The progress line: "£60.00 of £60.00 split", "£40.00 of £60.00 split. £20.00 to go."
  const progressLine = (): string | null => {
    const { kind, unit, gap } = evaluation.balance;
    if (idle || isItem || kind === 'pending') return null;
    const common = t.expenses.common;
    const tail = (diff: string, line: string) =>
      kind === 'short'
        ? `${line}. ${common.toGo(diff)}`
        : kind === 'over'
          ? `${line}. ${common.tooMuch(diff)}`
          : line;
    if (unit === 'percent') {
      const done = kind === 'short' ? 10000 - gap : kind === 'over' ? 10000 + gap : 10000;
      return tail(`${formatScaled(gap, 2)}%`, s.progressPercent(formatScaled(done, 2)));
    }
    if (unit !== 'money' || total === null) return null;
    const whole = Math.abs(total);
    const done = kind === 'short' ? whole - gap : kind === 'over' ? whole + gap : whole;
    return tail(
      formatAmount(gap, currency),
      s.progressMoney(formatAmount(done, currency), formatAmount(whole, currency)),
    );
  };
  const line = progressLine();
  const gapKind = evaluation.balance.kind === 'short' || evaluation.balance.kind === 'over';
  const statusText = idle
    ? s.itemStart
    : gapKind && line !== null
      ? line
      : (problem ??
        line ??
        (evaluation.method === 'equal'
          ? s.balancedEqual(draft.included.length)
          : evaluation.method === 'item' && evaluation.receiptTotal !== null
            ? t.expenses.items.receiptBalanced
            : evaluation.balance.unit === 'percent'
              ? s.balancedPercent
              : s.balancedWeight));
  const balanced = problem === null && !idle;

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
              {shown.map((m) => {
                const included = draft.included.includes(m.id);
                const share = evaluation.shares?.find((x) => x.member_id === m.id);
                const fieldError = evaluation.fieldErrors[m.id];
                const kind = draft.method;
                const fieldText =
                  fieldError === 'money'
                    ? s.fieldInvalidMoney
                    : fieldError === 'percent'
                      ? s.fieldInvalidPercent
                      : fieldError === 'weight'
                        ? s.fieldInvalidWeight
                        : null;
                return (
                  <li key={m.id} className="split-row">
                    <label className="split-row__who">
                      <input
                        type="checkbox"
                        className="split-row__check"
                        checked={included}
                        aria-label={s.include(m.name)}
                        onChange={() => setDraft(toggleIncluded(draft, m.id, memberOrder))}
                      />
                      <Avatar letter={initialOf(m.name)} />
                      <span className="split-row__name" title={m.name}>
                        {m.name}
                      </span>
                    </label>
                    {included && kind !== 'equal' && kind !== 'item' ? (
                      <div className="split-row__input">
                        <MoneyField
                          label={
                            kind === 'exact'
                              ? s.exactLabel(m.name)
                              : kind === 'percent'
                                ? s.percentLabel(m.name)
                                : s.weightLabel(m.name)
                          }
                          hideLabel
                          unit={
                            kind === 'exact' ? currency : kind === 'percent' ? s.unitPercent : ''
                          }
                          value={draft[kind][m.id] ?? ''}
                          onChange={(value) => setText(kind, m.id, value)}
                          error={fieldText}
                        />
                      </div>
                    ) : null}
                    <span
                      className="split-row__share"
                      aria-label={
                        share ? s.shareOf(m.name, formatAmount(share.amount, currency)) : undefined
                      }
                    >
                      {share && included ? formatAmount(share.amount, currency) : ''}
                    </span>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>

      <p className="field__hint">{s.rounding}</p>

      <div className="split-actions">
        {props.onSavePreset !== undefined &&
        (draft.method === 'percent' || draft.method === 'weight') ? (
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
          className={`notice totals-bar ${idle ? 'notice--info totals-bar--idle' : balanced ? 'notice--success totals-bar--ok' : 'notice--error totals-bar--bad'}`}
        >
          <span className="totals-bar__icon" aria-hidden="true">
            {idle ? 'i' : balanced ? '✓' : '!'}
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
