import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { MoneyField } from '../src/components/form/fields';
import { SumInput } from '../src/components/form/SumField';
import { cleanSumText } from '../src/components/money';

/** A form that keeps the amount it gets, as every screen with an amount does. */
function Form({ onAmount = () => undefined }: { onAmount?: (text: string) => void }) {
  const [amount, setAmount] = useState('');
  return (
    <>
      <MoneyField
        label="Amount"
        currency="GBP"
        value={amount}
        onChange={(text) => {
          setAmount(text);
          onAmount(text);
        }}
      />
      <button type="button" onClick={() => setAmount('99.00')}>
        Pay all
      </button>
    </>
  );
}

const phone = () =>
  vi
    .spyOn(window, 'matchMedia')
    .mockImplementation(
      (media) => ({ media, matches: media.includes('coarse') }) as MediaQueryList,
    );

describe('a sum in the amount field', () => {
  it('shows the total while typing and leaves it in the field', async () => {
    const user = userEvent.setup();
    render(<Form />);
    await user.type(screen.getByLabelText('Amount'), '12.50+8');
    expect(screen.getByLabelText('Amount')).toHaveValue('12.50+8');
    expect(screen.getByRole('status')).toHaveTextContent('= £ 20.50');

    await user.tab();

    expect(screen.getByLabelText('Amount')).toHaveValue('20.50');
  });

  it('gives the form plain amounts only', async () => {
    const onAmount = vi.fn();
    render(<Form onAmount={onAmount} />);

    await userEvent.type(screen.getByLabelText('Amount'), '5+3');

    expect(onAmount.mock.calls.flat()).toEqual(['5', '5.00', '8.00']);
  });

  it('puts in the marks a phone keypad lacks, at the caret', async () => {
    phone();
    const user = userEvent.setup();
    render(<Form />);
    const input = screen.getByLabelText<HTMLInputElement>('Amount');
    await user.type(input, '128');
    input.setSelectionRange(2, 2);

    await user.click(screen.getByRole('button', { name: 'Plus' }));

    expect(input).toHaveValue('12+8');
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(3);
  });

  it('keeps a sum with no total as typed, for the form to refuse', async () => {
    const onAmount = vi.fn();
    const user = userEvent.setup();
    render(<Form onAmount={onAmount} />);

    await user.type(screen.getByLabelText('Amount'), '5/0');
    await user.tab();

    expect(screen.getByLabelText('Amount')).toHaveValue('5÷0');
    expect(onAmount).toHaveBeenLastCalledWith('5÷0');
  });

  it('shows an amount set from outside in place of the sum', async () => {
    const user = userEvent.setup();
    render(<Form />);
    await user.type(screen.getByLabelText('Amount'), '5+3');

    await user.click(screen.getByRole('button', { name: 'Pay all' }));

    expect(screen.getByLabelText('Amount')).toHaveValue('99.00');
  });

  it.each([
    ['£12,50 + 3*2', '12.50+3×2'],
    ['£\u202f1,234.50-4/2', '1234.50−4÷2'],
    ['5+-3', '5−3'],
    ['-5', '-5'],
    ['+5', '5'],
    ['12,5x', '12.5'],
  ])('cleans %j to %j', (raw, text) => {
    expect(cleanSumText(raw)).toBe(text);
  });
});

/** An exact split or a payer's amount: a small input in a label, beside the currency sign. */
function Small() {
  const [amount, setAmount] = useState('');
  return (
    <label>
      <span aria-hidden="true">£</span>
      <SumInput aria-label="Amount" currency="GBP" value={amount} onChange={setAmount} />
    </label>
  );
}

describe('a sum in a small amount field', () => {
  it('shows the total while typing and leaves it in the field', async () => {
    const user = userEvent.setup();
    render(<Small />);
    await user.type(screen.getByLabelText('Amount'), '12.50+8');
    expect(screen.getByRole('status')).toHaveTextContent('= £ 20.50');

    await user.click(document.body);

    expect(screen.getByLabelText('Amount')).toHaveValue('20.50');
  });

  it('keeps the label on the input, not on a mark', async () => {
    phone();
    const user = userEvent.setup();
    render(<Small />);
    await user.click(screen.getByLabelText('Amount'));

    await user.click(screen.getByText('£'));

    expect(screen.getByLabelText('Amount')).toHaveFocus();
    expect(screen.getByLabelText('Amount')).toHaveValue('');
  });
});
