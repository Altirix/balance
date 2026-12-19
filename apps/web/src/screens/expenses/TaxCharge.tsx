import { useId } from 'react';
import { Card, Row, Rows } from '../../components/Card';
import { Segments } from '../../components/Segments';
import { CheckIcon } from '../../components/icons';
import {
  setTaxIncluded,
  tickTaxItem,
  typeTaxAmount,
  typeTaxRate,
  type ChargeStep,
} from '../../features/expenses/charge-edit';
import {
  canAddGroup,
  removeTaxLine,
  toAllItems,
  toSomeItems,
  type TaxLine,
} from '../../features/expenses/item-extras';
import type { ItemsDraft } from '../../features/expenses/split-draft';
import { t } from '../../i18n';
import { ChargeHero, DeleteCharge, type ChargeSheetPart } from './ChargeParts';
import { TextRow } from '../../components/form/DetailsCard';

const c = () => t.sheets.items;

/** A tax line: rate and amount fill each other in; all items or the ticked ones. */
export function TaxCharge(
  props: ChargeSheetPart & {
    line: TaxLine;
    /** "Some items" or "All items" moves the tax to another line: the sheet follows it. */
    onMove: (code: string | null, items: ItemsDraft) => void;
  },
) {
  const { items, currency, onChange } = props.ctx;
  const { line } = props;
  const uid = useId();
  const code = line.code;
  const { typing } = props;
  const apply = (step: ChargeStep) => {
    props.onTyping(step.typing);
    if (step.items !== null) onChange(step.items);
  };
  const onApplies = (some: boolean) => {
    if (some === (code !== null)) return;
    if (some) {
      const made = toSomeItems(items, currency);
      props.onMove(made.code, made.items);
    } else if (code !== null) {
      props.onMove(null, toAllItems(items, code, currency));
    }
  };
  return (
    <>
      <ChargeHero
        label={props.label}
        amount={typing.amount}
        currency={currency}
        onAmount={(text) => apply(typeTaxAmount(typing, items, code, text, currency))}
        note={c().sharedByValue}
      />
      <Card id={`${uid}-details`} title={t.sheets.item.details}>
        <Rows>
          <TextRow
            id={`${uid}-rate`}
            label={c().rateLabel}
            value={typing.rate}
            placeholder="—"
            inputMode="decimal"
            error={null}
            onChange={(text) => apply(typeTaxRate(typing, items, code, text, currency))}
          />
          <Row label={c().alreadyIncluded}>
            <input
              type="checkbox"
              className="charge-sheet__check"
              aria-label={c().alreadyIncluded}
              checked={items.taxIncluded}
              onChange={(e) =>
                apply(setTaxIncluded(typing, items, code, e.target.checked, currency))
              }
            />
          </Row>
          <li className="charge-sheet__tabs">
            <Segments
              label={c().appliesTo}
              options={['all', 'some'] as const}
              value={code === null ? 'all' : 'some'}
              name={(o) => (o === 'all' ? c().allItems : c().someItems)}
              disabled={(o) => o === 'some' && code === null && !canAddGroup(items)}
              onChange={(o) => onApplies(o === 'some')}
            />
          </li>
        </Rows>
      </Card>
      {code === null ? null : (
        <TaxItems
          items={items}
          code={code}
          id={`${uid}-on`}
          onTick={(lineId, on) =>
            apply(tickTaxItem(typing, items, { ...line, code }, { lineId, on }, currency))
          }
        />
      )}
      <DeleteCharge
        onDelete={() => {
          onChange(removeTaxLine(items, code, currency));
          props.onClose();
        }}
      />
    </>
  );
}

/** "On these items": a tick for each item. The last one ticked stays: never a tax on no item. */
function TaxItems(props: {
  items: ItemsDraft;
  code: string;
  id: string;
  onTick: (lineId: string, on: boolean) => void;
}) {
  const { items, code } = props;
  const ticked = items.lines.filter((l) => l.taxCode === code).length;
  return (
    <Card id={props.id} title={c().onTheseItems}>
      <Rows>
        {items.lines.map((l) => (
          <li key={l.id} className="split-line">
            <label className="charge-sheet__tick">
              <input
                type="checkbox"
                checked={l.taxCode === code}
                disabled={l.taxCode === code && ticked === 1}
                onChange={(e) => props.onTick(l.id, e.target.checked)}
              />
              <span className="charge-sheet__circle" aria-hidden="true">
                <CheckIcon className="icon" />
              </span>
              <span className="split-line__name">{l.name}</span>
            </label>
            <span className="split-line__amount">{l.price}</span>
          </li>
        ))}
      </Rows>
    </Card>
  );
}
