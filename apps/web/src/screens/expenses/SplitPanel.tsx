import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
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
import { Notice } from './fields';
import '../../styles/split-card.css';

interface SplitPanelProps {
  split: SplitDraft;
  evaluation: SplitEvaluation;
  /** Signed total of the expense, or null while the amount is not valid. */
  total: number | null;
  currency: string;
  /** Members who can be in the split, in order. */
  members: readonly MemberOption[];
  /** Members not in the split, most often split with first. */
  addable: readonly MemberOption[];
  /** How often each member shares an expense with you; avatar tones. */
  counts: ReadonlyMap<string, number>;
  tones: ReadonlyMap<string, number>;
  /**
   * People in the split who are not in the group on the date: the day they left ("5 Jun"), or
   * null when they were not in it for another reason.
   */
  absent: ReadonlyMap<string, string | null>;
  /** "Preset: Rent. Change": the name of the Preset pill. */
  presetLabel: string;
  /** The preset menu (`PresetMenu`), shown in place of the rows while open. */
  presetMenu: (close: () => void) => ReactNode;
  /** Notes of the chosen preset (`PresetNotes`). */
  presetNotes: ReactNode;
  /** The Items tab (`ItemsCard`), shown in place of the rows on an item split. */
  items: ReactNode;
  error: string | null;
  onChange: (split: SplitDraft) => void;
}

/**
 * The split card of Add expense (boards AddExpense, AddExpenseShares, AddExpenseExact,
 * AddExpenseAddPerson, AddExpenseAddMany, AddExpenseNoAmount): "Split · N people" with Preset ▾,
 * the Equal / Shares / Exact / Items switch, one row per person in the split with × to take them out,
 * and "Add a member". Equal rows are read-only; Shares rows have a stepper and their percent;
 * Exact rows an amount, with the total line saying what is left or over.
 */
export function SplitPanel(props: SplitPanelProps) {
  const { split, evaluation, total, currency } = props;
  const c = t.sheets.split;
  const order = props.members.map((m) => m.id);
  const rows = props.members.filter((m) => split.included.includes(m.id));
  const [menu, setMenu] = useState(false);
  const pillRef = useRef<HTMLButtonElement>(null);
  const choose = (method: SplitMethod) =>
    props.onChange(selectMethod(split, method, { total, currency }));
  const shareOf = (id: string) =>
    evaluation.shares?.find((s) => s.member_id === id)?.amount ?? null;
  const setValue = (kind: 'exact' | 'weight', id: string, value: string) =>
    props.onChange({ ...split, [kind]: { ...split[kind], [id]: value } });
  const add = (ids: readonly string[]) =>
    props.onChange(ids.reduce((d, id) => toggleIncluded(d, id, order), split));
  const isItem = split.method === 'item';
  const absentOnes = isItem ? [] : rows.filter((m) => props.absent.has(m.id));

  return (
    <>
      <section className="split-card" aria-labelledby="split-card-title">
        <div className="split-card__head">
          <h2 id="split-card-title" className="split-card__title">
            {c.title}
            {isItem ? null : (
              <>
                {' '}
                <span className="split-card__count">· {c.people(rows.length)}</span>
              </>
            )}
          </h2>
          {isItem ? null : (
            <button
              type="button"
              className="split-card__preset"
              aria-label={props.presetLabel}
              aria-expanded={menu}
              ref={pillRef}
              onClick={() => setMenu(!menu)}
            >
              {c.preset} <span aria-hidden="true">▾</span>
            </button>
          )}
        </div>
        {menu ? (
          <PresetDropdown pillRef={pillRef} onClose={() => setMenu(false)}>
            {props.presetMenu(() => setMenu(false))}
          </PresetDropdown>
        ) : null}
        {props.presetNotes}
        <MethodTabs method={split.method} onChoose={choose} />
        <div
          id="split-card-rows"
          role="tabpanel"
          aria-labelledby={tabIdOf(split.method, split.method)}
        >
          {isItem ? (
            props.items
          ) : (
            <ul aria-label={c.rows} className="split-card__rows">
              {rows.map((m) => (
                <li key={m.id} className="split-line">
                  <span className="split-line__who">
                    <span className="split-line__name">{m.name}</span>
                    {props.absent.has(m.id) ? (
                      <span className="split-line__left">
                        {absentLine(props.absent.get(m.id) ?? null)}
                      </span>
                    ) : null}
                  </span>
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
          )}
        </div>
        {isItem ? null : (
          <TotalLine split={split} evaluation={evaluation} total={total} currency={currency} />
        )}
        {props.error ? (
          <p id="split-card-error" className="field__error">
            {props.error}
          </p>
        ) : null}
        <AddMembers
          addable={isItem ? [] : props.addable}
          everyone={props.members.length}
          counts={props.counts}
          tones={props.tones}
          onAdd={add}
        />
      </section>
      {absentOnes.map((m) => (
        <Notice key={m.id} tone="error" role="status">
          {absentNotice(m.name, props.absent.get(m.id) ?? null)}
        </Notice>
      ))}
    </>
  );
}

function absentLine(left: string | null): string {
  return left === null ? t.sheets.split.notInGroup : t.sheets.split.leftOn(left);
}

function absentNotice(name: string, left: string | null): string {
  const c = t.sheets.split;
  return left === null ? c.notInNotice(name) : c.leftNotice(name, left);
}

/**
 * The id of a method's tab. The chosen one is FIELD_IDS.split, focused on a split problem; a
 * percent split from a preset shows its amounts until a tab is chosen, so then the first is.
 */
function tabIdOf(method: SplitMethod, chosen: SplitMethod): string {
  const focus = PANEL_METHODS.includes(chosen) ? chosen : PANEL_METHODS[0];
  return method === focus ? FIELD_IDS.split : `split-card-tab-${method}`;
}

/**
 * The Preset ▾ menu, anchored under the pill over the split rows, which stay in place. Escape or a
 * tap outside closes it and gives focus back to the pill.
 */
function PresetDropdown(props: {
  pillRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  children: ReactNode;
}) {
  const { pillRef, onClose } = props;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('button, input')?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (ref.current?.contains(target) || pillRef.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [onClose, pillRef]);
  return (
    <div
      ref={ref}
      className="preset-menu"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        onClose();
        pillRef.current?.focus();
      }}
    >
      {props.children}
    </div>
  );
}

/** The split card's tabs: the editor's methods, then Items (G108, board AddExpenseItemsNew). */
const PANEL_METHODS: readonly SplitMethod[] = [...EDITOR_METHODS, 'item'];

/** Equal / Shares / Exact / Items, a full-width segmented row; arrow keys move and choose. */
function MethodTabs(props: { method: SplitMethod; onChoose: (method: SplitMethod) => void }) {
  const tabRefs = useRef<Partial<Record<SplitMethod, HTMLButtonElement | null>>>({});
  const onTabKey = (event: KeyboardEvent, index: number) => {
    const last = PANEL_METHODS.length - 1;
    const targets: Record<string, number> = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    };
    const target = targets[event.key];
    const method = target === undefined ? undefined : PANEL_METHODS[target];
    if (method === undefined) return;
    event.preventDefault();
    props.onChoose(method);
    tabRefs.current[method]?.focus();
  };
  return (
    <div role="tablist" aria-label={t.sheets.split.methods} className="split-card__methods">
      {PANEL_METHODS.map((method, index) => (
        <button
          key={method}
          id={tabIdOf(method, props.method)}
          ref={(el) => {
            tabRefs.current[method] = el;
          }}
          type="button"
          role="tab"
          aria-selected={props.method === method}
          aria-controls="split-card-rows"
          tabIndex={tabIdOf(method, props.method) === FIELD_IDS.split ? 0 : -1}
          onClick={() => props.onChoose(method)}
          onKeyDown={(e) => onTabKey(e, index)}
        >
          {method === 'item' ? t.sheets.items.tab : t.expenses.methods[method]}
        </button>
      ))}
    </div>
  );
}

// "All N members…" opens the sheet, which loads when first opened.
const AddToSplitSheet = lazy(() =>
  import('./AddToSplitSheet').then((m) => ({ default: m.AddToSplitSheet })),
);

/** Chips shown under "Add a member" before the "All N members…" sheet takes over. */
const ADD_CHIPS = 3;

/**
 * "+ Add a member", then the chips (boards AddExpenseAddPerson, AddExpenseAddMany): "+ Everyone"
 * when two or more can join, each person, and past three, "All N members…", which opens the
 * "Add to the split" sheet.
 */
function AddMembers(props: {
  addable: readonly MemberOption[];
  everyone: number;
  counts: ReadonlyMap<string, number>;
  tones: ReadonlyMap<string, number>;
  onAdd: (ids: readonly string[]) => void;
}) {
  const c = t.sheets.split;
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const allRef = useRef<HTMLButtonElement>(null);
  const many = props.addable.length > ADD_CHIPS;
  if (props.addable.length === 0) return null;
  if (!open) {
    return (
      <button type="button" className="split-card__add" onClick={() => setOpen(true)}>
        <PlusIcon className="icon" />
        {c.addMember}
      </button>
    );
  }
  return (
    <div className="split-card__adding" role="group" aria-label={c.addMember}>
      <span className="split-card__adding-label" aria-hidden="true">
        {c.addLabel}
      </span>
      {!many && props.addable.length > 1 ? (
        <button
          type="button"
          className="cat-chip split-chip--all"
          aria-label={c.everyoneLabel}
          onClick={() => props.onAdd(props.addable.map((m) => m.id))}
        >
          {c.everyone}
        </button>
      ) : null}
      {props.addable.slice(0, ADD_CHIPS).map((m) => (
        <button
          key={m.id}
          type="button"
          className="cat-chip"
          aria-label={c.addOneLabel(m.name)}
          onClick={() => props.onAdd([m.id])}
        >
          {c.addOne(m.name)}
        </button>
      ))}
      {many ? (
        <button
          ref={allRef}
          type="button"
          className="cat-chip cat-chip--more"
          aria-haspopup="dialog"
          onClick={() => setSheet(true)}
        >
          {c.allMembers(props.everyone)}
        </button>
      ) : null}
      {sheet
        ? createPortal(
            <Suspense fallback={null}>
              <AddToSplitSheet
                members={props.addable}
                counts={props.counts}
                tones={props.tones}
                returnRef={allRef}
                onClose={() => setSheet(false)}
                onAdd={(ids) => {
                  setSheet(false);
                  props.onAdd(ids);
                }}
              />
            </Suspense>,
            document.body,
          )
        : null}
    </div>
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
      <span aria-hidden="true">{share === null ? c.dash : amount}</span>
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
