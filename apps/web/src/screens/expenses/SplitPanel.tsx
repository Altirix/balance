import { useRef, type KeyboardEvent } from 'react';
import type { SplitMethod } from '@balance/schema';
import { CloseIcon, PlusIcon } from '../../components/icons';
import { currencySymbol } from '../../features/currency/format';
import { amountToInputText, formatAmount } from '../../features/expenses/format';
import type { MemberOption } from '../../features/expenses/members';
import { cleanAmountText } from '../../features/expenses/money-input';
import {
  EDITOR_METHODS,
  selectMethod,
  toggleIncluded,
  type SplitDraft,
  type SplitEvaluation,
} from '../../features/expenses/split-draft';
import { t } from '../../i18n';
import { FIELD_IDS } from './expense-form-model';
import { percentText, sharesOf, sharesText, totalShares } from './split-card-model';
import '../../styles/split-card.css';

interface SplitPanelProps {
  split: SplitDraft;
  evaluation: SplitEvaluation;
  /** Signed total of the expense, or null while the amount is not valid. */
  total: number | null;
  currency: string;
  /** Members who can be in the split, in order. */
  members: readonly MemberOption[];
  /** The preset that fills the split, said under the head; null for none. */
  note: string | null;
  error: string | null;
  onChange: (split: SplitDraft) => void;
  /** "+ Add a person". */
  onAdd: () => void;
}

/**
 * The split card of Add expense (boards AddExpense, AddExpenseShares, AddExpenseExact): "Split ·
 * N people", the Equal / Shares / Exact switch, one row per person in the split with × to take
 * them out, and "Add a person". Equal rows are read-only; Shares rows have a stepper and their
 * percent; Exact rows an amount, with the total line saying what is left or over.
 */
export function SplitPanel(props: SplitPanelProps) {
  const { split, evaluation, total, currency } = props;
  const c = t.sheets.split;
  const order = props.members.map((m) => m.id);
  const rows = props.members.filter((m) => split.included.includes(m.id));
  // The field to focus on a split problem: the chosen tab, or the first when none is (a percent
  // split from a preset shows its amounts until a tab is chosen).
  const focusTab = EDITOR_METHODS.includes(split.method) ? split.method : EDITOR_METHODS[0];
  const tabId = (method: SplitMethod) =>
    method === focusTab ? FIELD_IDS.split : `split-card-tab-${method}`;
  const tabRefs = useRef<Partial<Record<SplitMethod, HTMLButtonElement | null>>>({});
  const choose = (method: SplitMethod) =>
    props.onChange(selectMethod(split, method, { total, currency }));

  const onTabKey = (event: KeyboardEvent, index: number) => {
    const last = EDITOR_METHODS.length - 1;
    const targets: Record<string, number> = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    };
    const target = targets[event.key];
    const method = target === undefined ? undefined : EDITOR_METHODS[target];
    if (method === undefined) return;
    event.preventDefault();
    choose(method);
    tabRefs.current[method]?.focus();
  };

  const shareOf = (id: string) =>
    evaluation.shares?.find((s) => s.member_id === id)?.amount ?? null;
  const setValue = (kind: 'exact' | 'weight', id: string, value: string) =>
    props.onChange({ ...split, [kind]: { ...split[kind], [id]: value } });

  return (
    <section className="split-card" aria-labelledby="split-card-title">
      <div className="split-card__head">
        <h2 id="split-card-title" className="split-card__title">
          {c.title} <span className="split-card__count">· {c.people(rows.length)}</span>
        </h2>
        <div role="tablist" aria-label={c.methods} className="split-card__methods">
          {EDITOR_METHODS.map((method, index) => (
            <button
              key={method}
              id={tabId(method)}
              ref={(el) => {
                tabRefs.current[method] = el;
              }}
              type="button"
              role="tab"
              aria-selected={split.method === method}
              aria-controls="split-card-rows"
              tabIndex={method === focusTab ? 0 : -1}
              onClick={() => choose(method)}
              onKeyDown={(e) => onTabKey(e, index)}
            >
              {t.expenses.methods[method]}
            </button>
          ))}
        </div>
      </div>
      {props.note === null ? null : <p className="split-card__note">{props.note}</p>}
      <div id="split-card-rows" role="tabpanel" aria-labelledby={tabId(split.method)}>
        <ul aria-label={c.rows} className="split-card__rows">
          {rows.map((m) => (
            <li key={m.id} className="split-line">
              <span className="split-line__name">{m.name}</span>
              <RowValue
                split={split}
                member={m}
                share={shareOf(m.id)}
                currency={currency}
                onValue={(kind, value) => setValue(kind, m.id, value)}
              />
              {rows.length > 1 ? (
                <button
                  type="button"
                  className="split-line__remove"
                  aria-label={c.remove(m.name)}
                  onClick={() => props.onChange(toggleIncluded(split, m.id, order))}
                >
                  <CloseIcon className="icon" />
                </button>
              ) : (
                <span className="split-line__remove" aria-hidden="true" />
              )}
            </li>
          ))}
        </ul>
      </div>
      <TotalLine split={split} evaluation={evaluation} total={total} currency={currency} />
      {props.error ? (
        <p id="split-card-error" className="field__error">
          {props.error}
        </p>
      ) : null}
      <button type="button" className="split-card__add" onClick={props.onAdd}>
        <PlusIcon className="icon" />
        {c.add}
      </button>
    </section>
  );
}

interface RowValueProps {
  split: SplitDraft;
  member: MemberOption;
  /** This person's share in minor units, or null until the split and the amount are valid. */
  share: number | null;
  currency: string;
  onValue: (kind: 'exact' | 'weight', value: string) => void;
}

/** The right side of a row: the Equal amount, the Shares stepper, or the Exact amount. */
function RowValue({ split, member: m, share, currency, onValue }: RowValueProps) {
  const c = t.sheets.split;
  const symbol = currencySymbol(currency);
  const amount = share === null ? '' : amountToInputText(Math.abs(share), currency);
  if (split.method === 'weight') {
    const mine = sharesOf(split.weight[m.id]);
    const set = (n: number) => onValue('weight', sharesText(Math.max(1, n)));
    return (
      <span className="split-line__value">
        <span className="split-line__part" aria-hidden="true">
          <span>{percentText(mine, totalShares(split))}</span>
          {share === null ? null : <span>{`${symbol}${amount}`}</span>}
        </span>
        <span className="stepper">
          <button
            type="button"
            aria-label={c.less(m.name)}
            disabled={mine <= 1}
            onClick={() => set(Math.ceil(mine) - 1)}
          >
            −
          </button>
          <input
            className="stepper__input"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            aria-label={t.expenses.split.weightLabel(m.name)}
            value={split.weight[m.id] ?? ''}
            onChange={(e) => onValue('weight', cleanAmountText(e.target.value))}
          />
          <button
            type="button"
            aria-label={c.more(m.name)}
            onClick={() => set(Math.floor(mine) + 1)}
          >
            +
          </button>
        </span>
      </span>
    );
  }
  if (split.method === 'exact') {
    return (
      <label className="split-line__money">
        <span aria-hidden="true">{symbol}</span>
        <input
          type="text"
          inputMode="decimal"
          autoComplete="off"
          aria-label={t.expenses.split.exactLabel(m.name)}
          value={split.exact[m.id] ?? ''}
          onChange={(e) => onValue('exact', cleanAmountText(e.target.value))}
        />
      </label>
    );
  }
  return (
    <span
      className="split-line__money split-line__money--read"
      aria-label={share === null ? undefined : c.pays(m.name, `${symbol}${amount}`)}
    >
      <span aria-hidden="true">{symbol}</span>
      <span aria-hidden="true">{amount}</span>
    </span>
  );
}

/** Shares: "Total · 4 shares · 100%" and the percent tip. Exact: "€35.00 of €38.00 · €3.00 left". */
function TotalLine(props: {
  split: SplitDraft;
  evaluation: SplitEvaluation;
  total: number | null;
  currency: string;
}) {
  const c = t.sheets.split;
  const { split, evaluation, total, currency } = props;
  if (split.method === 'weight') {
    return (
      <div className="split-card__total">
        <p className="split-total">
          <span>{c.total}</span>
          <span>{c.sharesTotal(sharesText(totalShares(split)))}</span>
        </p>
        <p className="split-card__tip">{c.percentTip}</p>
      </div>
    );
  }
  if (split.method !== 'exact' || total === null) return null;
  const { balance } = evaluation;
  const done =
    balance.kind === 'short'
      ? Math.abs(total) - balance.gap
      : balance.kind === 'over'
        ? Math.abs(total) + balance.gap
        : Math.abs(total);
  const fmt = (n: number) => formatAmount(n, currency);
  const gap =
    balance.kind === 'short'
      ? c.left(fmt(balance.gap))
      : balance.kind === 'over'
        ? c.over(fmt(balance.gap))
        : null;
  return (
    <div className="split-card__total">
      <p className="split-total" role="status">
        <span>{c.exactOf(fmt(done), fmt(Math.abs(total)))}</span>
        {gap === null ? null : <span className="split-total__gap">{gap}</span>}
      </p>
    </div>
  );
}
