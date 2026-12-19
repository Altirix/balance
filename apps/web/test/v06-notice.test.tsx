import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Notice } from '../src/components/Notice';

/*
 * Screens draw their notices with the shared Notice; the classes must stay the ones the raw
 * markup had, so the stylesheets and the design drift shots see the same page.
 */
describe('Notice classes', () => {
  it.each([
    [undefined, 'notice'],
    ['success', 'notice notice--success'],
    ['warning', 'notice notice--warning'],
    ['error', 'notice notice--error'],
  ] as const)('tone %s draws a paragraph with class "%s"', (tone, className) => {
    render(<Notice tone={tone}>Saved.</Notice>);

    const notice = screen.getByText('Saved.');
    expect(notice.tagName).toBe('P');
    expect(notice.className).toBe(className);
  });

  it('adds a screen class after the tone', () => {
    render(
      <Notice tone="warning" role="status" className="assign-status">
        Two lines to assign.
      </Notice>,
    );

    expect(screen.getByRole('status').className).toBe('notice notice--warning assign-status');
  });
});
