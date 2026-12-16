import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { Segments } from '../src/components/Segments';

const NAMES = { a: 'On-device OCR', b: 'External LLM' } as const;

function One({ disabled = false }: { disabled?: boolean }) {
  const [value, setValue] = useState<'a' | 'b'>('a');
  return (
    <Segments
      label="How should we read the receipt?"
      options={['a', 'b'] as const}
      value={value}
      name={(o) => NAMES[o]}
      disabled={() => disabled}
      onChange={setValue}
    />
  );
}

function Several() {
  const [values, setValues] = useState<readonly ('a' | 'b')[]>(['a']);
  return (
    <Segments
      label="How should we read the receipt?"
      options={['a', 'b'] as const}
      value={values}
      name={(o) => NAMES[o]}
      onChange={(v) =>
        setValues((now) => (now.includes(v) ? now.filter((x) => x !== v) : [...now, v]))
      }
    />
  );
}

describe('Segments', () => {
  it('is a named group with the chosen option pressed, and a tap changes it', async () => {
    const user = userEvent.setup();
    render(<One />);
    expect(screen.getByRole('group', { name: 'How should we read the receipt?' })).toBeVisible();
    const device = screen.getByRole('button', { name: NAMES.a });
    const llm = screen.getByRole('button', { name: NAMES.b });
    expect(device).toHaveAttribute('aria-pressed', 'true');
    await user.click(llm);
    expect(llm).toHaveAttribute('aria-pressed', 'true');
    expect(device).toHaveAttribute('aria-pressed', 'false');
  });

  it('takes no choice on a disabled option', async () => {
    const user = userEvent.setup();
    render(<One disabled />);
    const llm = screen.getByRole('button', { name: NAMES.b });
    expect(llm).toBeDisabled();
    await user.click(llm);
    expect(llm).toHaveAttribute('aria-pressed', 'false');
  });

  it('lets several be on, by tap and by the keyboard', async () => {
    const user = userEvent.setup();
    render(<Several />);
    const device = screen.getByRole('button', { name: NAMES.a });
    const llm = screen.getByRole('button', { name: NAMES.b });
    await user.click(llm);
    expect(llm).toHaveAttribute('aria-pressed', 'true');
    expect(device).toHaveAttribute('aria-pressed', 'true');
    device.focus();
    await user.keyboard(' ');
    expect(device).toHaveAttribute('aria-pressed', 'false');
  });
});
