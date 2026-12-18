import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ProgressBar } from '../src/components/ProgressBar';

describe('ProgressBar', () => {
  it('shows how far along it is, with the count in words read out', () => {
    // Arrange / Act
    render(
      <ProgressBar
        label="Restore progress"
        max={131}
        value={121}
        status="Sending the photos: 121 of 131."
      />,
    );

    // Assert
    const bar = screen.getByRole('progressbar', { name: 'Restore progress' });
    expect(bar).toHaveAttribute('value', '121');
    expect(bar).toHaveAttribute('max', '131');
    expect(screen.getByRole('status')).toHaveTextContent('Sending the photos: 121 of 131.');
  });

  it('never runs past the end or before the start', () => {
    // Arrange / Act
    render(
      <>
        <ProgressBar label="Over" max={10} value={12} />
        <ProgressBar label="Under" max={10} value={-3} />
      </>,
    );

    // Assert
    expect(screen.getByRole('progressbar', { name: 'Over' })).toHaveAttribute('value', '10');
    expect(screen.getByRole('progressbar', { name: 'Under' })).toHaveAttribute('value', '0');
  });

  it('shows a bar with no amount while the total is not known yet', () => {
    // Arrange / Act
    render(<ProgressBar label="Making the group" status="Making the new group." />);

    // Assert
    expect(screen.getByRole('progressbar', { name: 'Making the group' })).not.toHaveAttribute(
      'value',
    );
  });

  it('still shows a bar when there is nothing to send', () => {
    // Arrange / Act
    render(<ProgressBar label="Empty" max={0} value={0} />);

    // Assert
    const bar = screen.getByRole('progressbar', { name: 'Empty' });
    expect(bar).toHaveAttribute('max', '1');
    expect(bar).toHaveAttribute('value', '0');
  });
});
