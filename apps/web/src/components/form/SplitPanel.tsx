import { SumInput } from './SumField';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { DropdownPanel } from '../Dropdown';
import type { SplitMethod } from '@balance/schema';
import { CloseIcon } from '../icons';
import {
  amountToInputText,
  cleanAmountText,
  currencySymbol,
  formatAmount,
  MONEY_GAP,
} from '../money';
import type { MemberOption } from '../../features/expenses/data';
import type { SplitDraft, SplitEdit, SplitEvaluation } from '../../features/expenses/split';
import { t } from '../../i18n';
import { AbsentWho } from './absent';
import { AddChips, personChips } from './AddChips';
import { PersonPick } from './PersonPick';

import { FIELD_IDS } from './field-ids';
import { percentText, sharesOf, sharesText, totalShares } from './split-card-model';
import { Card, Tabs } from '../Card';
import { Notice } from '../Notice';

interface SplitPanelProps {
  split: SplitDraft;
  evaluation: SplitEvaluation;
  /** Signed total of the expense, or null while the amount is not valid. */
  total: number | null;
  currency: string;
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
  presetLabel?: string;
  /** The preset menu (`PresetMenu`), shown in place of the rows while open. */
  presetMenu?: (close: () => void) => ReactNode;
  /** Notes of the chosen preset (`PresetNotes`). */
  presetNotes?: ReactNode;
  /** The Items tab (`ItemsCard`), shown in place of the rows on an item split. */
  items?: ReactNode;
  /** The tabs offered; a recurring bill has no Items. */
  methods?: readonly SplitMethod[];
  error: string | null;
  onEdit: (edit: SplitEdit) => void;
}

/**
 * The split card of Add expense (boards AddExpense, AddExpenseShares, AddExpenseExact,
 * AddExpenseAddPerson, AddExpenseAddMany, AddExpenseNoAmount): "Split · N people" with Preset ▾,
 * the Equal / Shares / Exact / Items switch, one row per person in the split with × to take them out
 * (one person alone is "Name ▾" instead, swapped like the one payer), and "Add a member". Equal rows are read-only; Shares rows have a stepper and their percent;
 * Exact rows an amount, with the total line saying what is left or over.
 */
export function SplitPanel(props: SplitPanelProps) {
  const { split, evaluation, total, currency } = props;
  const c = t.sheets.split;
  const methods = props.methods ?? PANEL_METHODS;
  const rows = props.members.filter((m) => split.included.includes(m.id));
  const [menu, setMenu] = useState(false);
  const closeMenu = useCallback(() => setMenu(false), []);
  const pillRef = useRef<HTMLButtonElement>(null);
  const shareOf = (id: string) =>
    evaluation.shares?.find((s) => s.member_id === id)?.amount ?? null;
  const isItem = split.method === 'item';
  const absentOnes = isItem ? [] : rows.filter((m) => props.absent.has(m.id));

  return (
    <>
      <Card
        id="split-card-title"
        title={t.common.split}
        count={isItem ? undefined : c.people(rows.length)}
        // On Items an empty space of the pill's height takes its place, so the card below keeps
        // its place as the tabs switch and the pill comes and goes.
        action={
          props.presetMenu === undefined ? undefined : isItem ? (
            <span className="split-card__preset-space" aria-hidden="true" />
          ) : (
            <button
              type="button"
              className="split-card__preset"
              aria-label={props.presetLabel}
              aria-expanded={menu}
              ref={pillRef}
              onClick={() => setMenu(!menu)}
            >
              {t.common.preset} <span aria-hidden="true">▾</span>
            </button>
          )
        }
      >
        {menu ? (
          <DropdownPanel triggerRef={pillRef} className="preset-menu" onClose={closeMenu}>
            {props.presetMenu?.(() => setMenu(false))}
          </DropdownPanel>
        ) : null}
        {props.presetNotes}
        <MethodTabs
          methods={methods}
          method={split.method}
          onChoose={(method) => props.onEdit({ kind: 'method', method })}
        />
        <div
          id="split-card-rows"
          role="tabpanel"
          aria-labelledby={tabIdOf(methods, split.method, split.method)}
        >
          {isItem ? (
            props.items
          ) : rows.length === 0 ? null : (
            <ul aria-label={c.rows} className="split-card__rows">
              {rows.map((m) => (
                <SplitRow
                  key={m.id}
                  {...props}
                  member={m}
                  alone={rows.length === 1}
                  share={shareOf(m.id)}
                />
              ))}
            </ul>
          )}
        </div>
        {isItem ? null : (
          <TotalLine split={split} evaluation={evaluation} total={total} currency={currency} />
        )}
        <AddMembers
          addable={isItem ? [] : props.addable}
          everyone={props.members.length}
          counts={props.counts}
          tones={props.tones}
          onAdd={(ids) => props.onEdit({ kind: 'toggle', ids })}
        />
      </Card>
      {/* Why the split cannot be saved, in a warning card under the split card. */}
      <Notice id="split-card-error" tone="warning" role="status">
        {props.error}
      </Notice>
      {absentOnes.map((m) => (
        <Notice key={m.id} tone="error" role="status">
          {absentNotice(m.name, props.absent.get(m.id) ?? null)}
        </Notice>
      ))}
    </>
  );
}

/**
 * One person's row: their name, their part, and × to take them out. One person alone is
 * "Name ▾", which swaps them for someone else like the one payer, with no ×.
 */
function SplitRow(
  props: SplitPanelProps & { member: MemberOption; alone: boolean; share: number | null },
) {
  const { member: m, alone } = props;
  const c = t.sheets.split;
  const who = <AbsentWho name={m.name} id={m.id} absent={props.absent} />;
  return (
    <li className={alone ? 'split-line person-pick-row' : 'split-line'}>
      {alone ? (
        <PersonPick
          id="split-one-pick"
          label={c.swapLabel}
          value={m.id}
          members={props.members}
          others={props.addable}
          onChange={(by) => props.onEdit({ kind: 'replace', id: m.id, by })}
        >
          {who}
        </PersonPick>
      ) : (
        who
      )}
      {props.split.method === 'exact' ? (
        <ExactValue {...props} />
      ) : (
        <RowValue
          split={props.split}
          member={m}
          share={props.share}
          currency={props.currency}
          onValue={(field, text) => props.onEdit({ kind: 'value', field, id: m.id, text })}
        />
      )}
      {alone ? (
        <span className="split-line__remove" aria-hidden="true" />
      ) : (
        <button
          type="button"
          className="split-line__remove"
          aria-label={c.remove(m.name)}
          onClick={() => props.onEdit({ kind: 'toggle', ids: [m.id] })}
        >
          <CloseIcon className="icon" />
        </button>
      )}
    </li>
  );
}

function absentNotice(name: string, left: string | null): string {
  const c = t.sheets.split;
  return left === null ? c.notInNotice(name) : c.leftNotice(name, left);
}

/**
 * The id of a method's tab. The chosen one is FIELD_IDS.split, focused on a split problem; a
 * percent split from a preset shows its amounts until a tab is chosen, so then the first is.
 */
function tabIdOf(
  methods: readonly SplitMethod[],
  method: SplitMethod,
  chosen: SplitMethod,
): string {
  const focus = methods.includes(chosen) ? chosen : methods[0];
  return method === focus ? FIELD_IDS.split : `split-card-tab-${method}`;
}

/** The split card's tabs: the editor's methods, then Items (G108, board AddExpenseItemsNew). */
const PANEL_METHODS: readonly SplitMethod[] = ['equal', 'weight', 'exact', 'item'];

/** Equal / Shares / Exact / Items; arrow keys move and choose. */
function MethodTabs(props: {
  methods: readonly SplitMethod[];
  method: SplitMethod;
  onChoose: (method: SplitMethod) => void;
}) {
  const { methods, method } = props;
  return (
    <Tabs
      label={t.common.splitMethod}
      options={methods}
      value={method}
      name={(m) => (m === 'item' ? t.sheets.items.tab : t.expenses.methods[m])}
      tabId={(m) => tabIdOf(methods, m, method)}
      focusable={methods.includes(method) ? method : methods[0]}
      controls="split-card-rows"
      onChange={props.onChoose}
    />
  );
}

/**
 * The chips that add people to the split, always shown like Add a payer (boards
 * AddExpenseAddPerson, AddExpenseAddMany): "Everyone" when two or three can join, each person,
 * and past three, "All N members…", which opens the "Add to the split" sheet.
 */
function AddMembers(props: {
  addable: readonly MemberOption[];
  everyone: number;
  counts: ReadonlyMap<string, number>;
  tones: ReadonlyMap<string, number>;
  onAdd: (ids: readonly string[]) => void;
}) {
  const c = t.sheets.split;
  if (props.addable.length === 0) return null;
  return (
    <AddChips
      people={personChips(props.addable, props.tones, props.counts)}
      everyone={props.everyone}
      label={t.common.addAMember}
      lead={c.addLabel}
      chipLabel={c.addOneLabel}
      everyoneChip
      onAdd={props.onAdd}
    />
  );
}

interface RowValueProps {
  split: SplitDraft;
  member: MemberOption;
  /** This person's share in minor units, or null until the split and the amount are valid. */
  share: number | null;
  currency: string;
  onValue: (kind: 'weight', value: string) => void;
}

/** The right side of a row on Exact: the person's amount, typed. */
function ExactValue(props: SplitPanelProps & { member: MemberOption }) {
  const { id, name } = props.member;
  return (
    <label className="split-line__money typed-line">
      <span aria-hidden="true">{currencySymbol(props.currency)}</span>
      <SumInput
        currency={props.currency}
        aria-label={t.expenses.split.exactLabel(name)}
        value={props.split.exact[id] ?? ''}
        onChange={(text) => props.onEdit({ kind: 'value', field: 'exact', id, text })}
      />
    </label>
  );
}

/** The right side of a row: the Equal amount or the Shares stepper. */
function RowValue({ split, member: m, share, currency, onValue }: RowValueProps) {
  const c = t.sheets.split;
  const symbol = currencySymbol(currency);
  const amount = share === null ? '' : amountToInputText(Math.abs(share), currency);
  if (split.method === 'weight') {
    const mine = sharesOf(split.weight[m.id]);
    const set = (n: number) => onValue('weight', sharesText(Math.max(1, n)));
    return (
      <span className="split-line__value">
        <span className="text-fine split-line__part" aria-hidden="true">
          <span>{percentText(mine, totalShares(split))}</span>
          {share === null ? null : <span>{`${symbol}${MONEY_GAP}${amount}`}</span>}
        </span>
        <span className="stepper typed-line">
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
  return (
    <span
      className="split-line__money split-line__money--read"
      aria-label={share === null ? undefined : c.pays(m.name, `${symbol}${MONEY_GAP}${amount}`)}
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
          <span>{t.common.total}</span>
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
