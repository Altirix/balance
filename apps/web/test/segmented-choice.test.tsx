import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { SegmentedChoice } from '../src/components/SegmentedChoice';

function Harness({ disabled = false }: { disabled?: boolean }) {
  const [value, setValue] = useState<'a' | 'b'>('a');
  return (
    <SegmentedChoice
      legend="How should we read the receipt?"
      name="mode"
      options={[
        { value: 'a', label: 'On-device OCR' },
        { value: 'b', label: 'External LLM' },
      ]}
      value={value}
      onChange={setValue}
      disabled={disabled}
    />
  );
}

describe('SegmentedChoice', () => {
  it('is a named radio group with one checked option', () => {
    render(<Harness />);
    const group = screen.getByRole('radiogroup', { name: 'How should we read the receipt?' });
    expect(group).toBeVisible();
    expect(screen.getByRole('radio', { name: 'On-device OCR' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'External LLM' })).not.toBeChecked();
  });

  it('changes by tap and by the arrow keys', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByText('External LLM'));
    expect(screen.getByRole('radio', { name: 'External LLM' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'On-device OCR' })).not.toBeChecked();
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('radio', { name: 'On-device OCR' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'On-device OCR' })).toHaveFocus();
  });

  it('takes no choice while disabled', async () => {
    const user = userEvent.setup();
    render(<Harness disabled />);
    await user.click(screen.getByText('External LLM'));
    expect(screen.getByRole('radio', { name: 'On-device OCR' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'External LLM' })).toBeDisabled();
  });
});
