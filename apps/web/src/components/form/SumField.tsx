import {
  type FocusEvent,
  type InputHTMLAttributes,
  type ReactNode,
  type RefObject,
  useRef,
} from 'react';
import { parseAmountText, readSum, SUM_MARKS } from '@balance/core';
import { t } from '../../i18n';
import { createStore, useOwned } from '../../state/store';
import { cleanSumText, formatAmount } from '../money';
import '../../styles/sum-bar.css';

interface Sum {
  value: string;
  currency: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
}

const isSum = (text: string) => SUM_MARKS.some((mark) => text.includes(mark));

/**
 * An amount input that takes a sum ("12.50+8"). The form only ever gets the total, so nothing
 * past the field knows about sums. While it is typed in, a bar holds the + − × ÷ a phone's
 * number keypad lacks, and the total; leaving the field leaves the total in it.
 *
 * Gives the input's text and change, the focus handlers of the element round the input and the
 * bar, and the bar, or null while there is none.
 */
function useSum(
  { value, currency, onChange, onBlur }: Sum,
  ref: RefObject<HTMLInputElement | null>,
) {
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
  const wrapper = {
    onFocus: () => store.set((s) => ({ ...s, active: true })),
    onBlur: (e: FocusEvent<HTMLDivElement>) => {
      if (e.currentTarget.contains(e.relatedTarget)) return;
      store.set({ active: false, text: total ?? text, sent: value });
      onBlur?.();
    },
  };
  const bar =
    isSum(text) || (typed.active && window.matchMedia('(pointer: coarse)').matches) ? (
      <div className="sum-bar">
        {SUM_MARKS.map((mark) => (
          <button
            key={mark}
            type="button"
            className="sum-bar__mark"
            aria-label={t.common.sum[mark]}
            // A keyboard has the marks: Tab goes on to the next field.
            tabIndex={-1}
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
    ) : null;
  return {
    input: {
      value: text,
      onChange: (e: { target: { value: string } }) => type(e.target.value),
      // A small box widens for a sum (split-card.css, item-sheet.css).
      'data-sum': isSum(text) ? true : undefined,
    },
    wrapper,
    bar,
  };
}

interface SumFieldProps extends Sum {
  className: string;
  /** The field around its input, which takes `input` and the ref. */
  children: (
    input: ReturnType<typeof useSum>['input'],
    ref: RefObject<HTMLInputElement | null>,
  ) => ReactNode;
}

/** A big amount field that takes a sum, its bar over the label. */
export function SumField({ className, children, ...props }: SumFieldProps) {
  const ref = useRef<HTMLInputElement>(null);
  const sum = useSum(props, ref);
  return (
    <div className={className} {...sum.wrapper}>
      {sum.bar}
      {children(sum.input, ref)}
    </div>
  );
}

type SumInputProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'value' | 'onChange' | 'type' | 'inputMode'
> & {
  currency: string;
  value: string;
  onChange: (value: string) => void;
  inputRef?: RefObject<HTMLInputElement | null>;
};

/**
 * A small amount input in a row or box that takes a sum like the big ones. It adds no box of its
 * own: the input lays out as if it were there alone, and the bar lies against what holds it. The
 * bar comes after the input, so a label round both still labels the input.
 */
export function SumInput({ currency, value, onChange, inputRef, ...rest }: SumInputProps) {
  const own = useRef<HTMLInputElement>(null);
  const ref = inputRef ?? own;
  const sum = useSum({ value, currency, onChange }, ref);
  return (
    <div className="sum-input" {...sum.wrapper}>
      <input
        {...rest}
        {...sum.input}
        ref={ref}
        type="text"
        inputMode="decimal"
        autoComplete="off"
      />
      {sum.bar}
    </div>
  );
}
