import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetLines } from '../src/screens/members/AccountSection';

afterEach(() => vi.restoreAllMocks());

describe('the account reset of a member (UI-13)', () => {
  it('writes its end date in the English of the app, whatever the browser language', () => {
    const toLocale = vi.spyOn(Date.prototype, 'toLocaleString');
    const due = '2026-12-24T10:30:00.000Z';

    const lines = resetLines(
      { kind: 'timed', started_on: '2026-12-17', needed: 0, voters: [], due_at: due },
      null,
    );

    expect(toLocale).toHaveBeenCalledWith('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
    expect(lines.join(' ')).toContain('24 Dec 2026');
  });
});
