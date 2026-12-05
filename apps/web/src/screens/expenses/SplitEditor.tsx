import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { SPLIT_METHODS, type PresetSplit, type SplitMethod } from '@balance/schema';
import { t } from '../../i18n';
import { formatAmount } from '../../features/expenses/format';
import { initialOf, type MemberOption } from '../../features/expenses/members';
import {
  evaluateSplit,
  itemNameProblem,
  selectMethod,
  toggleIncluded,
  type SplitDraft,
} from '../../features/expenses/split-draft';
import { Avatar, MoneyField } from './fields';
import { ItemEditor } from './ItemEditor';
import { SavePresetBox } from '../presets/SavePresetBox';
import { itemNameMessage, splitProblem } from './messages';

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
  const headingRef = useRef<HTMLHeadingElement>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const memberOrder = useMemo(() => members.map((m) => m.id), [members]);
  const isItem = draft.method === 'item';
  const methods = props.methods ?? SPLIT_METHODS;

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

  const context = isItem
    ? s.receiptContext(
        evaluation.receiptTotal === null ? '' : formatAmount(evaluation.receiptTotal, currency),
      )
    : total === null
      ? props.payerName
      : s.context(formatAmount(total, currency), props.payerName);

  const statusText =
    problem ??
    (evaluation.balance.unit === 'percent'
      ? s.balancedPercent
      : evaluation.method === 'exact' && total !== null
        ? s.balancedExact(formatAmount(total, currency))
        : evaluation.method === 'equal'
          ? s.balancedEqual(draft.included.length)
          : evaluation.method === 'item' && evaluation.receiptTotal !== null
            ? t.expenses.items.receiptBalanced
            : s.balancedWeight);
  const balanced = problem === null;

  return (
    <section aria-labelledby="split-title" className="split-editor">
      <div className="screen-top">
        <button
          type="button"
          className="button button--secondary screen-top__back"
          aria-label={t.expenses.common.back}
          onClick={props.onCancel}
        >
          {'‹'}
        </button>
        <h1 id="split-title" tabIndex={-1} ref={headingRef}>
          {s.title}
        </h1>
      </div>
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
            onChange={(items) => setDraft({ ...draft, items })}
            members={members}
            evaluation={evaluation}
            currency={currency}
            refund={refund}
          />
        ) : (
          <>
            <h2 className="split-editor__subheading">
              {props.membersHeading ?? s.membersHeading(props.dateLabel)}
            </h2>
            <ul className="split-rows" aria-label={s.membersList}>
              {members.map((m) => {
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
                      <span className="split-row__name">{m.name}</span>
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

      <div
        id="split-status"
        role="status"
        aria-label={s.totalCheck}
        className={`totals-bar${balanced ? ' totals-bar--ok' : ' totals-bar--bad'}`}
      >
        <span className="totals-bar__icon" aria-hidden="true">
          {balanced ? '✓' : '!'}
        </span>
        <span>
          {balanced ? `${s.balanced}. ` : ''}
          {statusText}
        </span>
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
