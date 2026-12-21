import { type FocusEvent, type ReactNode, type RefObject, useRef } from 'react';
import { parseAmountText, readSum, SUM_MARKS } from '@balance/core';
import { t } from '../../i18n';
import { createStore, useOwned } from '../../state/store';
import { cleanSumText, formatAmount } from '../money';
import '../../styles/sum-bar.css';

interface SumFieldProps {
  className: string;
  value: string;
  currency: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  /** The field around its input, which takes `input` and the ref. */
  children: (
    input: { value: string; onChange: (e: { target: { value: string } }) => void },
    ref: RefObject<HTMLInputElement | null>,
  ) => ReactNode;
}

const isSum = (text: string) => SUM_MARKS.some((mark) => text.includes(mark));

/**
 * An amount input that takes a sum ("12.50+8"). The form only ever gets the total, so nothing
 * past the field knows about sums. While it is typed in, a bar over the label holds the + − × ÷
 * a phone's number keypad lacks, and the total; leaving the field leaves the total in it.
 */
export function SumField({ value, currency, onChange, onBlur, ...props }: SumFieldProps) {
  const ref = useRef<HTMLInputElement>(null);
  // The sum as typed and the amount the form got for it: another amount from outside replaces it.
  const store = useOwned(() => createStore({ active: false, text: value, sent: value }));
  const typed = store.use();
  const text = typed.sent === value ? typed.text : value;
  const total = isSum(text) ? readSum(text, currency) : null;
  const read = parseAmountText(total ?? '', currency, { allowZero: true, allowNegative: true });

  const type = (raw: string) => {
    const next = cleanSumText(raw);
    const sent = (isSum(next) ? readSum(next, currency) : null) ?? next;
    store.set({ active: true, text: next, sent });
    onChange(sent);
  };
  const press = (mark: string) => {
    const input = ref.current;
    if (input === null) return;
    input.focus();
    input.setRangeText(mark, input.selectionStart ?? 0, input.selectionEnd ?? 0, 'end');
    type(input.value);
  };
  const leave = (e: FocusEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget)) return;
    store.set({ active: false, text: total ?? text, sent: value });
    onBlur?.();
  };

  return (
    <div
      className={props.className}
      onFocus={() => store.set((s) => ({ ...s, active: true }))}
      onBlur={leave}
    >
      {isSum(text) || (typed.active && window.matchMedia('(pointer: coarse)').matches) ? (
        <div className="sum-bar">
          {SUM_MARKS.map((mark) => (
            <button
              key={mark}
              type="button"
              className="sum-bar__mark"
              aria-label={t.common.sum[mark]}
              // The input keeps the focus, so the phone's keypad stays open.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => press(mark)}
            >
              {mark}
            </button>
          ))}
          <output className="sum-bar__total">
            {read.ok ? `= ${formatAmount(read.amount, currency)}` : null}
          </output>
        </div>
      ) : null}
      {props.children({ value: text, onChange: (e) => type(e.target.value) }, ref)}
    </div>
  );
}
