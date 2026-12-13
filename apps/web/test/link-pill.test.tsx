import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { LinkPill } from '../src/components/LinkPill';
import { en } from '../src/i18n/en';

const LINK = 'https://balance.example/g#t=secret&g=group-1';

function renderPill() {
  return render(
    <LinkPill
      link={LINK}
      label="Group link"
      copyLabel="Copy group link"
      copied="Link copied."
      copyFailed="Could not copy."
      hint="Keep the link private."
    />,
  );
}

describe('LinkPill', () => {
  it('is one button that shows the link and copies it on tap, then says so', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    renderPill();
    const pill = screen.getByRole('button', { name: 'Copy group link' });
    expect(pill).toHaveTextContent(LINK);
    expect(pill.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByRole('status')).toHaveTextContent(en.app.linkTapToCopy);
    await user.click(pill);
    expect(writeText).toHaveBeenCalledWith(LINK);
    expect(screen.getByRole('status')).toHaveTextContent('Link copied.');
  });

  it('turns into a read-only field with the link when the clipboard refuses', async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('denied'));
    renderPill();
    await user.click(screen.getByRole('button', { name: 'Copy group link' }));
    expect(screen.getByRole('status')).toHaveTextContent('Could not copy.');
    const field = screen.getByLabelText<HTMLInputElement>('Group link');
    expect(field.value).toBe(LINK);
    expect(field.readOnly).toBe(true);
    expect(screen.queryByRole('button', { name: 'Copy group link' })).toBeNull();
  });
});
