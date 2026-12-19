import { useId } from 'react';
import type { ServiceSplit, ServiceSplitMode } from '@balance/schema';
import { Card, Rows } from '../../components/Card';
import { Segments } from '../../components/Segments';
import { MemberAvatar } from '../../components/MemberAvatar';
import { CheckIcon } from '../../components/icons';
import { amountForRate, rateForAmount } from '../../features/expenses/charge-edit';
import { removeFee, setFee, type ExtraField } from '../../features/expenses/item-extras';
import type { MemberOption } from '../../features/expenses/members';
import {
  SERVICE_SPLIT_MODES,
  chooseServiceMember,
  chooseServiceMode,
  defaultServiceSplit,
} from '../../features/expenses/service-split';
import type { FeeDraft } from '../../features/expenses/split-draft';
import { t } from '../../i18n';
import { ChargeHero, DeleteCharge, type ChargeSheetPart } from './ChargeParts';
import { TextRow } from '../../components/form/DetailsCard';

/*
 * A tip, discount or fee (boards ScanItemsChargeFee, ChargeNew): its amount, a rate of the items'
 * value that fills in from it and fills it in, and how it is split.
 */

const c = () => t.sheets.items;

/** A tip or discount: its amount and its split, like a fee's. */
export function FieldCharge(props: ChargeSheetPart & { field: ExtraField }) {
  const { items, onChange } = props.ctx;
  const { field } = props;
  const key = field === 'tip' ? 'tipSplit' : 'discountSplit';
  return (
    <ValueCharge
      {...props}
      amount={items[field]}
      setAmount={(text) => onChange({ ...items, [field]: text })}
      split={items[key] ?? defaultServiceSplit()}
      onSplit={(split) => onChange({ ...items, [key]: split })}
      onDelete={() => onChange({ ...items, [field]: '' })}
    />
  );
}

/** A fee (delivery, service charge): its own name, amount, rate of the items' value, and split. */
export function FeeCharge(props: ChargeSheetPart & { fee: FeeDraft }) {
  const { items, onChange } = props.ctx;
  const { fee } = props;
  return (
    <ValueCharge
      {...props}
      amount={fee.amount}
      setAmount={(amount) => onChange(setFee(items, fee.id, { amount }))}
      name={{ text: fee.name, onChange: (name) => onChange(setFee(items, fee.id, { name })) }}
      split={fee.split}
      onSplit={(split) => onChange(setFee(items, fee.id, { split }))}
      onDelete={() => onChange(removeFee(items, fee.id))}
    />
  );
}

/**
 * The hero, the Details card (rate and split) and Delete charge of a fee, tip or discount.
 * `setAmount` writes the amount text to the draft.
 */
function ValueCharge(
  props: ChargeSheetPart & {
    amount: string;
    setAmount: (text: string) => void;
    name?: { text: string; onChange: (text: string) => void };
    split: ServiceSplit;
    onSplit: (split: ServiceSplit) => void;
    onDelete: () => void;
  },
) {
  const { items, currency, members, meId, tones } = props.ctx;
  const uid = useId();
  const setRateText = (rate: string) => props.onTyping({ ...props.typing, rate });
  return (
    <>
      <ChargeHero
        label={props.label}
        amount={props.amount}
        currency={currency}
        name={props.name}
        onAmount={(text) => {
          props.setAmount(text);
          const rate = rateForAmount(items, currency, text);
          if (rate !== null) setRateText(rate);
        }}
      />
      <Card id={`${uid}-details`} title={t.sheets.item.details}>
        <Rows>
          <TextRow
            id={`${uid}-rate`}
            label={c().rateLabel}
            value={props.typing.rate}
            placeholder="—"
            inputMode="decimal"
            error={null}
            onChange={(text) => {
              setRateText(text);
              const amount = amountForRate(items, currency, text);
              if (amount !== null) props.setAmount(amount);
            }}
          />
          <SplitChoice
            members={members}
            meId={meId}
            tones={tones}
            split={props.split}
            onSplit={props.onSplit}
          />
        </Rows>
      </Card>
      <DeleteCharge
        onDelete={() => {
          props.onDelete();
          props.onClose();
        }}
      />
    </>
  );
}

/**
 * The split rows in the Details card of a fee, a tip or a discount: By item value | Equally | One
 * person, then a row per person for One person.
 */
function SplitChoice(props: {
  members: readonly MemberOption[];
  meId: string;
  tones: ReadonlyMap<string, number>;
  split: ServiceSplit;
  onSplit: (split: ServiceSplit) => void;
}) {
  const { members, meId, split } = props;
  const uid = useId();
  const fallback = members.some((m) => m.id === meId) ? meId : (members[0]?.id ?? meId);
  const choose = (mode: ServiceSplitMode) =>
    props.onSplit(chooseServiceMode(split, mode, fallback));
  const payer = split.mode === 'member' ? split.member_id : null;
  return (
    <>
      <li className="charge-sheet__tabs">
        <Segments
          label={c().splitIt}
          options={SERVICE_SPLIT_MODES}
          value={split.mode}
          name={(mode) => c().serviceModes[mode]}
          onChange={choose}
        />
      </li>
      {payer === null
        ? null
        : members.map((m) => (
            <li key={m.id} className="split-line">
              <label className="charge-sheet__tick charge-sheet__tick--person">
                <MemberAvatar name={m.name} index={props.tones.get(m.id) ?? 0} />
                <span className="split-line__name">{m.id === meId ? c().you : m.name}</span>
                <input
                  type="radio"
                  name={`${uid}-payer`}
                  checked={m.id === payer}
                  onChange={() => props.onSplit(chooseServiceMember(m.id))}
                />
                <span className="charge-sheet__circle" aria-hidden="true">
                  <CheckIcon className="icon" />
                </span>
              </label>
            </li>
          ))}
    </>
  );
}
