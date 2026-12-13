import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { en } from '../src/i18n/en';
import { GroupLinkSection } from '../src/screens/security/GroupLinkSection';

const s = en.security.link;
const GROUP = 'group-1';

/** The stored group row as the live query gives it. The test moves it on by hand. */
const stored = vi.hoisted(() => ({ row: { token: 'old-token', pin_set: false } }));

vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => stored.row }));
vi.mock('../src/db/schema', () => ({ getDb: () => ({}) }));
vi.mock('../src/group/security', () => ({
  rotateLink: () => Promise.resolve({ kind: 'done', pinSet: false }),
}));

afterEach(() => {
  stored.row = { token: 'old-token', pin_set: false };
});

describe('group link section', () => {
  it('never shows the replaced link as the new one while the stored row lags', async () => {
    const user = userEvent.setup();
    const view = render(<GroupLinkSection groupId={GROUP} />);
    await user.click(screen.getByRole('button', { name: s.rotate }));
    await user.click(screen.getByRole('button', { name: s.confirm }));

    // The rotation is done, but the live query still gives the old row.
    expect(screen.queryByRole('button', { name: s.copy })).toBeNull();

    stored.row = { token: 'new-token', pin_set: false };
    view.rerender(<GroupLinkSection groupId={GROUP} />);
    const pill = await screen.findByRole('button', { name: s.copy });
    expect(pill.textContent).toContain('new-token');
    expect(pill.textContent).not.toContain('old-token');
  });
});
