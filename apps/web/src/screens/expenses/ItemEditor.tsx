import { useState } from 'react';
import { MAX_RECEIPT_ITEMS } from '@balance/schema';
import { t } from '../../i18n';
import { formatAmount } from '../../features/expenses/format';
import { initialOf, type MemberOption } from '../../features/expenses/members';
import { amountMessage, itemNameMessage } from './messages';
import { parseAmountText, type AmountError } from '../../features/expenses/money-input';
import {
  newItemLine,
  type ItemLineDraft,
  type ItemsDraft,
  type SplitEvaluation,
} from '../../features/expenses/split-draft';
import { defaultServiceSplit, hasServiceCharge } from '../../features/expenses/service-split';
import { Avatar, MoneyField, Notice, Switch } from './fields';
import { ServiceSplitField } from './ServiceSplitField';
import { MemberTools, filterMembers, needsMemberTools } from './MemberTools';
import '../../styles/split.css';

interface ItemEditorProps {
  items: ItemsDraft;
  onChange: (items: ItemsDraft) => void;
  members: MemberOption[];
  evaluation: SplitEvaluation;
  currency: string;
  refund: boolean;
  /** Signed total of the expense, or null while the amount is not valid. */
  expenseTotal?: number | null;
}

/** Message of an optional money field (discount, tax, tip). */
function optionalError(text: string, currency: string): string | null {
  const parsed = parseAmountText(text, currency, { allowZero: true, emptyIsZero: true });
  return parsed.ok ? null : amountMessage(parsed.error, parsed.digits, currency);
}

function priceMessage(error: AmountError, digits: number, currency: string): string {
  return error === 'empty' || error === 'zero' || error === 'invalid' || error === 'negative'
    ? t.expenses.items.errorPrice
    : amountMessage(error, digits, currency);
}

/**
 * Item method: type receipt lines, pick a member, tap lines to assign (D21).
 * A line can have several members. Money in the breakdown comes from core `itemSplitPreview`.
 */
export function ItemEditor(props: ItemEditorProps) {
  const { items, onChange, members, evaluation, currency } = props;
  const s = t.expenses.items;
  const [selected, setSelected] = useState<string | undefined>(members[0]?.id);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<ReadonlySet<string>>(new Set());
  const nameOf = (id: string) => members.find((m) => m.id === id)?.name ?? '?';

  const setLines = (lines: ItemLineDraft[]) => onChange({ ...items, lines });
  const patchLine = (id: string, patch: Partial<ItemLineDraft>) =>
    setLines(items.lines.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  const setEditingFor = (id: string, on: boolean) =>
    setEditing((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const toggleAssign = (line: ItemLineDraft) => {
    if (selected === undefined) return;
    const has = line.assignees.includes(selected);
    // Weights of a saved receipt stay with their members. A member who leaves the line loses theirs.
    const weights = { ...line.weights };
    if (has) delete weights[selected];
    patchLine(line.id, {
      assignees: has
        ? line.assignees.filter((a) => a !== selected)
        : members.map((m) => m.id).filter((id) => id === selected || line.assignees.includes(id)),
      weights,
    });
  };

  const atLineLimit = items.lines.length >= MAX_RECEIPT_ITEMS;
  const addLine = () => {
    if (atLineLimit) return;
    const line = newItemLine();
    setLines([...items.lines, line]);
    setEditingFor(line.id, true);
  };

  const tools = needsMemberTools(members.length);
  const shownMembers = tools ? filterMembers(members, query) : members;
  const expenseTotal = props.expenseTotal ?? null;

  const preview = evaluation.preview;
  // The choice of how the service charge is split shows once there is a service charge.
  const hasService = hasServiceCharge(items.service ?? '', currency);
  const unassignedCount = preview?.unassignedItemIds.length ?? 0;
  const lineError = (id: string) => evaluation.itemErrors.lines[id];

  return (
    <div className="item-editor">
      <p className="field__hint">{s.hint}</p>

      {tools ? <MemberTools query={query} onQuery={setQuery} total={members.length} /> : null}
      <div role="group" aria-label={s.memberPicker} className="chip-strip">
        {shownMembers.map((m) => (
          <button
            key={m.id}
            type="button"
            className="chip"
            aria-pressed={selected === m.id}
            title={m.name}
            onClick={() => setSelected(m.id)}
          >
            <Avatar letter={initialOf(m.name)} />
            <span className="chip__name">{m.name}</span>
          </button>
        ))}
      </div>
      {shownMembers.length === 0 ? (
        <p className="member-empty field__hint">{t.expenses.split.noMatch}</p>
      ) : null}

      {items.lines.length === 0 ? (
        <p className="field__hint">
          {s.emptyLines}
          {expenseTotal !== null && expenseTotal !== 0
            ? ` ${s.amountNote(formatAmount(Math.abs(expenseTotal), currency))}`
            : ''}
        </p>
      ) : null}
      <ul className="item-lines" aria-label={s.lines}>
        {items.lines.map((line, index) => {
          const open = editing.has(line.id);
          const errs = lineError(line.id);
          const label = line.name.trim() === '' ? s.nameDefault(index + 1) : line.name.trim();
          const priceParsed = parseAmountText(line.price, currency, { allowNegative: true });
          const priceText = priceParsed.ok ? formatAmount(priceParsed.amount, currency) : '';
          const names = line.assignees.map(nameOf).join(', ');
          const assigned = line.assignees.length > 0;
          const pressed = selected !== undefined && line.assignees.includes(selected);
          // An open line is being typed in: show only a price that is typed and wrong.
          // A closed line shows every problem, so the person sees what is left to fix.
          const nameProblem = errs?.name ?? null;
          const nameError =
            nameProblem !== null && (!open || nameProblem !== 'empty')
              ? itemNameMessage(nameProblem)
              : null;
          const priceError =
            errs?.price && (!open || line.price.trim() !== '')
              ? priceParsed.ok
                ? null
                : priceMessage(priceParsed.error, priceParsed.digits, currency)
              : null;
          return (
            <li key={line.id} className={`item-line${assigned ? '' : ' item-line--unassigned'}`}>
              <div className="item-line__row">
                <button
                  type="button"
                  className="item-line__assign"
                  aria-pressed={pressed}
                  aria-label={s.toggleLine(
                    label,
                    priceText,
                    assigned ? s.assignedTo(names) : s.notAssigned,
                  )}
                  onClick={() => toggleAssign(line)}
                >
                  <span className="item-line__text" aria-hidden="true">
                    <span className="item-line__name">{label}</span>
                    <span className="item-line__price">{priceText}</span>
                  </span>
                  <span className="item-line__who" aria-hidden="true">
                    {assigned ? (
                      line.assignees.map((id) => <Avatar key={id} letter={initialOf(nameOf(id))} />)
                    ) : (
                      <span className="item-line__none">{s.notAssigned}</span>
                    )}
                  </span>
                </button>
                <button
                  type="button"
                  className="button button--secondary item-line__edit"
                  aria-expanded={open}
                  aria-label={open ? s.done(label) : s.edit(label)}
                  onClick={() => setEditingFor(line.id, !open)}
                >
                  {open ? '✓' : '✎'}
                </button>
              </div>
              {!open && (nameError ?? priceError) ? (
                <p className="field__error item-line__error">{nameError ?? priceError}</p>
              ) : null}
              {open ? (
                <div className="item-line__fields">
                  <div className="field">
                    <label className="field__label" htmlFor={`item-name-${line.id}`}>
                      {s.name}
                    </label>
                    <input
                      id={`item-name-${line.id}`}
                      className="input"
                      value={line.name}
                      aria-invalid={nameError !== null}
                      aria-describedby={
                        nameError === null ? undefined : `item-name-error-${line.id}`
                      }
                      onChange={(e) => patchLine(line.id, { name: e.target.value })}
                    />
                    {nameError === null ? null : (
                      <p id={`item-name-error-${line.id}`} className="field__error">
                        {nameError}
                      </p>
                    )}
                  </div>
                  <MoneyField
                    id={`item-price-${line.id}`}
                    label={s.price}
                    unit={currency}
                    value={line.price}
                    onChange={(price) => patchLine(line.id, { price })}
                    error={priceError}
                  />
                  <button
                    type="button"
                    className="button button--secondary"
                    onClick={() => setLines(items.lines.filter((l) => l.id !== line.id))}
                  >
                    {s.remove(label)}
                  </button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        className="button button--secondary button--block"
        onClick={addLine}
        disabled={atLineLimit}
        aria-describedby={atLineLimit ? 'item-limit' : undefined}
      >
        {s.add}
      </button>
      {atLineLimit ? (
        <p id="item-limit" className="field__hint" role="status">
          {s.limitReached(MAX_RECEIPT_ITEMS)}
        </p>
      ) : null}

      <div className="stack item-extras">
        <MoneyField
          label={s.discount}
          hint={s.discountHint}
          unit={currency}
          value={items.discount}
          onChange={(discount) => onChange({ ...items, discount })}
          error={optionalError(items.discount, currency)}
        />
        <MoneyField
          label={s.tax}
          unit={currency}
          value={items.tax}
          onChange={(tax) => onChange({ ...items, tax })}
          error={optionalError(items.tax, currency)}
        />
        <Switch
          label={s.taxIncluded}
          checked={items.taxIncluded}
          onChange={(taxIncluded) => onChange({ ...items, taxIncluded })}
        />
        <fieldset className="item-extras__group">
          <legend>{s.extras}</legend>
          <MoneyField
            label={s.service}
            hint={s.serviceHint}
            unit={currency}
            value={items.service ?? ''}
            onChange={(service) => onChange({ ...items, service })}
            error={optionalError(items.service ?? '', currency)}
          />
          {hasService ? (
            <ServiceSplitField
              idPrefix="item"
              value={items.serviceSplit ?? defaultServiceSplit()}
              members={members}
              fallbackMemberId={selected ?? members[0]?.id ?? ''}
              onChange={(serviceSplit) => onChange({ ...items, serviceSplit })}
            />
          ) : null}
          <MoneyField
            label={s.tip}
            hint={s.tipHint}
            unit={currency}
            value={items.tip}
            onChange={(tip) => onChange({ ...items, tip })}
            error={optionalError(items.tip, currency)}
          />
        </fieldset>
      </div>

      {props.refund ? <Notice tone="error">{s.refundNotice}</Notice> : null}

      {items.lines.length > 0 ? (
        <section aria-labelledby="owes-heading" className="owes">
          <h2 id="owes-heading" className="owes__heading">
            {s.owes}
          </h2>
          {preview !== null ? (
            <ul className="owes__list">
              {preview.members.map((m) => (
                <li key={m.member_id} className="owes__row">
                  <span>{nameOf(m.member_id)}</span>
                  <span className="owes__amount">{formatAmount(m.total, currency)}</span>
                </li>
              ))}
              {preview.unassigned.total !== 0 ? (
                <li className="owes__row owes__row--warn">
                  <span>{s.unassignedRow}</span>
                  <span className="owes__amount">
                    {formatAmount(preview.unassigned.total, currency)}
                  </span>
                </li>
              ) : null}
              <li className="owes__row owes__row--total">
                <span>{s.receiptTotal}</span>
                <span className="owes__amount">
                  {formatAmount(preview.receipt.total, currency)}
                </span>
              </li>
            </ul>
          ) : null}
          {unassignedCount > 0 ? (
            <p className="field__error" role="status">
              {s.itemsLeft(unassignedCount)}
            </p>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
