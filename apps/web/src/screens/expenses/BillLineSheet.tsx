import { useId, useState, type FormEvent } from 'react';
import type { ProjectionState } from '@balance/core';
import { BottomSheet } from '../../components/BottomSheet';
import { Card, Rows, Tabs } from '../../components/Card';
import { FieldProblems, problemsOf } from '../../components/FieldRow';
import { useModal } from '../../components/useModal';
import type { CheckLine } from '../../features/bill-check/plan';
import { amountToInputText } from '../../features/expenses/format';
import { parseAmountText } from '../../features/expenses/money-input';
import { t } from '../../i18n';
import { DateRow, TextRow } from '../../components/form/DetailsCard';

const KINDS = ['charge', 'credit'] as const;
type Kind = (typeof KINDS)[number];

interface BillLineSheetProps {
  state: ProjectionState;
  today: string;
  currency: string;
  /** The line to fix, or null to add one. */
  line: CheckLine | null;
  /** Dates of a new line: the bill's period. */
  fallback: { from: string; to: string };
  onClose: () => void;
  /** The fixed or new line; null removes the line. */
  onDone: (line: CheckLine | null) => void;
}

/**
 * One line of a bill on the check screen (17 Dec, board BillCheckDiffers): its kind, name,
 * amount and dates, fixed by hand when the reader got it wrong, or added when it missed it.
 */
export function BillLineSheet(props: BillLineSheetProps) {
  const s = t.billCheck.line;
  const uid = useId();
  const { rootRef, onKeyDown } = useModal<HTMLInputElement>(props.onClose, false);
  const start: CheckLine = props.line ?? {
    kind: 'charge',
    amount: 0,
    label: '',
    ...props.fallback,
  };
  const [kind, setKind] = useState<Kind>(start.kind);
  const [label, setLabel] = useState(start.label);
  const [amount, setAmount] = useState(
    props.line === null ? '' : amountToInputText(start.amount, props.currency),
  );
  const [from, setFrom] = useState(start.from);
  const [to, setTo] = useState(start.to);
  const [attempted, setAttempted] = useState(false);

  const parsed = parseAmountText(amount, props.currency);
  const amountError = attempted && !parsed.ok ? t.common.amountErrorEmpty : null;
  const dateError = to < from ? s.toBeforeFrom : null;

  function done(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    setAttempted(true);
    if (!parsed.ok || dateError !== null) return;
    props.onDone({ kind, amount: parsed.amount, from, to, label: label.trim() });
  }

  const ids = {
    amount: `${uid}-amount`,
    label: `${uid}-label`,
    from: `${uid}-from`,
    to: `${uid}-to`,
  };
  return (
    <BottomSheet
      modal={{ rootRef, onKeyDown }}
      titleId={`${uid}-title`}
      title={props.line === null ? s.add : s.fix}
      closeLabel={t.common.close}
      onClose={props.onClose}
    >
      <form className="stack" onSubmit={done} noValidate>
        <Tabs
          label={s.kind}
          options={KINDS}
          value={kind}
          name={(k) => s[k]}
          tabId={(k) => `${uid}-kind-${k}`}
          controls={`${uid}-fields`}
          onChange={setKind}
        />
        <div id={`${uid}-fields`} role="tabpanel" aria-labelledby={`${uid}-kind-${kind}`}>
          <Card id={`${uid}-card`} title={s.card}>
            <Rows>
              <TextRow
                id={ids.label}
                label={s.label}
                value={label}
                placeholder={s.label}
                error={null}
                onChange={setLabel}
              />
              <TextRow
                id={ids.amount}
                label={s.amount}
                value={amount}
                placeholder="0.00"
                inputMode="decimal"
                error={amountError}
                onChange={setAmount}
              />
              <DateRow
                id={ids.from}
                label={s.from}
                date={from}
                error={null}
                today={props.today}
                state={props.state}
                onDate={setFrom}
              />
              <DateRow
                id={ids.to}
                label={s.to}
                date={to}
                error={attempted ? dateError : null}
                today={props.today}
                state={props.state}
                onDate={setTo}
              />
            </Rows>
          </Card>
        </div>
        <FieldProblems
          problems={problemsOf([
            { id: ids.amount, value: amount, error: amountError },
            { id: ids.to, error: attempted ? dateError : null },
          ])}
        />
        <div className="button-row">
          <button type="submit" className="button">
            {s.done}
          </button>
          {props.line === null ? null : (
            <button
              type="button"
              className="button button--secondary"
              onClick={() => props.onDone(null)}
            >
              {s.remove}
            </button>
          )}
        </div>
      </form>
    </BottomSheet>
  );
}
