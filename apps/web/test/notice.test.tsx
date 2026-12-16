import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FieldError, Notice } from '../src/components/Notice';

describe('Notice and FieldError', () => {
  it('draw nothing for a message that is off', () => {
    const off = false as boolean;
    const { container } = render(
      <>
        <Notice tone="error" role="alert">
          {off && 'Could not save.'}
        </Notice>
        <Notice>{null}</Notice>
        <FieldError>{''}</FieldError>
      </>,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('draw the message with its tone and role', () => {
    render(
      <>
        <Notice tone="error" role="alert" className="extra">
          Could not save.
        </Notice>
        <Notice role="status">Saved on this device.</Notice>
        <FieldError>Enter an amount.</FieldError>
      </>,
    );
    const [error, field] = screen.getAllByRole('alert');
    expect(error).toHaveClass('notice', 'notice--error', 'extra');
    expect(error).toHaveTextContent('Could not save.');
    expect(field).toHaveClass('field__error');
    expect(screen.getByRole('status')).toHaveAttribute('class', 'notice notice--info');
  });
});
