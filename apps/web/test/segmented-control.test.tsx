import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { SegmentedControl } from '../src/components/SegmentedControl';

function Harness({ disabled = false }: { disabled?: boolean }) {
  const [value, setValue] = useState<'a' | 'b'>('a');
  return (
    <SegmentedControl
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

describe('SegmentedControl, one choice', () => {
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

function Toggles() {
  const [values, setValues] = useState<readonly ('a' | 'b')[]>(['a']);
  return (
    <SegmentedControl
      multiple
      legend="How should we read the receipt?"
      options={[
        { value: 'a', label: 'On-device OCR' },
        { value: 'b', label: 'External LLM' },
      ]}
      values={values}
      onToggle={(v) =>
        setValues((now) => (now.includes(v) ? now.filter((x) => x !== v) : [...now, v]))
      }
    />
  );
}

describe('SegmentedControl, several on', () => {
  it('is a named group of toggle buttons that keys and taps press', async () => {
    const user = userEvent.setup();
    render(<Toggles />);
    expect(screen.getByRole('group', { name: 'How should we read the receipt?' })).toBeVisible();
    const device = screen.getByRole('button', { name: 'On-device OCR' });
    const llm = screen.getByRole('button', { name: 'External LLM' });
    expect(device).toHaveAttribute('aria-pressed', 'true');
    expect(llm).toHaveAttribute('aria-pressed', 'false');
    await user.click(llm);
    expect(llm).toHaveAttribute('aria-pressed', 'true');
    expect(device).toHaveAttribute('aria-pressed', 'true');
    await user.tab();
    await user.tab();
    expect(device).toHaveFocus();
    await user.keyboard(' ');
    expect(device).toHaveAttribute('aria-pressed', 'false');
  });
});
