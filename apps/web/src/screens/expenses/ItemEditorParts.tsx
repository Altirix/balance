import { t } from '../../i18n';
import { formatAmount } from '../../features/expenses/format';
import { initialOf, type MemberOption } from '../../features/expenses/members';
import { parseAmountText, type AmountError } from '../../features/expenses/money-input';
import { defaultServiceSplit, hasServiceCharge } from '../../features/expenses/service-split';
import type {
  ItemLineDraft,
  ItemsDraft,
  SplitEvaluation,
} from '../../features/expenses/split-draft';
import { Avatar, MoneyField, Switch } from './fields';
import { amountMessage, itemNameMessage } from './messages';
import { ServiceSplitField } from './ServiceSplitField';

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

type LineErrors = SplitEvaluation['itemErrors']['lines'][string];

/**
 * The errors of a line. An open line is being typed in: show only a price that is typed and
 * wrong. A closed line shows every problem, so the person sees what is left to fix.
 */
export function lineErrors(
  line: ItemLineDraft,
  errs: LineErrors | undefined,
  open: boolean,
  currency: string,
) {
  const parsed = parseAmountText(line.price, currency, { allowNegative: true });
  const nameProblem = errs?.name ?? null;
  const nameError =
    nameProblem !== null && (!open || nameProblem !== 'empty')
      ? itemNameMessage(nameProblem)
      : null;
  const priceShown = Boolean(errs?.price) && (!open || line.price.trim() !== '');
  const priceError =
    priceShown && !parsed.ok ? priceMessage(parsed.error, parsed.digits, currency) : null;
  const priceText = parsed.ok ? formatAmount(parsed.amount, currency) : '';
  return { nameError, priceError, priceText };
}

interface ItemLineRowProps {
  line: ItemLineDraft;
  index: number;
  open: boolean;
  errors: LineErrors | undefined;
  currency: string;
  selected: string | undefined;
  nameOf: (id: string) => string;
  onAssign: () => void;
  onOpen: (open: boolean) => void;
  onPatch: (patch: Partial<ItemLineDraft>) => void;
  onRemove: () => void;
}

/** One receipt line: tap to assign the picked member; edit opens its name and price. */
export function ItemLineRow(props: ItemLineRowProps) {
  const { line, index, open, currency, selected, nameOf } = props;
  const s = t.expenses.items;
  const label = line.name.trim() === '' ? s.nameDefault(index + 1) : line.name.trim();
  const { nameError, priceError, priceText } = lineErrors(line, props.errors, open, currency);
  const names = line.assignees.map(nameOf).join(', ');
  const assigned = line.assignees.length > 0;
  const pressed = selected !== undefined && line.assignees.includes(selected);
  const closedError = open ? null : (nameError ?? priceError);
  return (
    <li className={`item-line${assigned ? '' : ' item-line--unassigned'}`}>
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
          onClick={props.onAssign}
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
          onClick={() => props.onOpen(!open)}
        >
          {open ? '✓' : '✎'}
        </button>
      </div>
      {closedError ? <p className="field__error item-line__error">{closedError}</p> : null}
      {open ? (
        <LineFields
          line={line}
          label={label}
          currency={currency}
          nameError={nameError}
          priceError={priceError}
          onPatch={props.onPatch}
          onRemove={props.onRemove}
        />
      ) : null}
    </li>
  );
}

interface LineFieldsProps {
  line: ItemLineDraft;
  label: string;
  currency: string;
  nameError: string | null;
  priceError: string | null;
  onPatch: (patch: Partial<ItemLineDraft>) => void;
  onRemove: () => void;
}

/** The name and price of an open line, and Remove. */
function LineFields({
  line,
  label,
  currency,
  nameError,
  priceError,
  onPatch,
  onRemove,
}: LineFieldsProps) {
  const s = t.expenses.items;
  const errorId = `item-name-error-${line.id}`;
  return (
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
          aria-describedby={nameError === null ? undefined : errorId}
          onChange={(e) => onPatch({ name: e.target.value })}
        />
        {nameError === null ? null : (
          <p id={errorId} className="field__error">
            {nameError}
          </p>
        )}
      </div>
      <MoneyField
        id={`item-price-${line.id}`}
        label={s.price}
        unit={currency}
        value={line.price}
        onChange={(price) => onPatch({ price })}
        error={priceError}
      />
      <button type="button" className="button button--secondary" onClick={onRemove}>
        {s.remove(label)}
      </button>
    </div>
  );
}

interface ItemExtrasProps {
  items: ItemsDraft;
  onChange: (items: ItemsDraft) => void;
  members: MemberOption[];
  currency: string;
  /** Who takes the service charge by default when it goes to one member. */
  fallbackMemberId: string;
}

/** Discount, tax, service charge (with how it is split) and tip. */
export function ItemExtras({
  items,
  onChange,
  members,
  currency,
  fallbackMemberId,
}: ItemExtrasProps) {
  const s = t.expenses.items;
  // The choice of how the service charge is split shows once there is a service charge.
  const hasService = hasServiceCharge(items.service ?? '', currency);
  return (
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
            fallbackMemberId={fallbackMemberId}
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
  );
}

interface OwesSectionProps {
  preview: SplitEvaluation['preview'];
  currency: string;
  nameOf: (id: string) => string;
}

/** Who owes what, the unassigned rest, the receipt total, and how many lines are left. */
export function OwesSection({ preview, currency, nameOf }: OwesSectionProps) {
  const s = t.expenses.items;
  const unassignedCount = preview?.unassignedItemIds.length ?? 0;
  return (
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
            <span className="owes__amount">{formatAmount(preview.receipt.total, currency)}</span>
          </li>
        </ul>
      ) : null}
      {unassignedCount > 0 ? (
        <p className="field__error" role="status">
          {s.itemsLeft(unassignedCount)}
        </p>
      ) : null}
    </section>
  );
}
