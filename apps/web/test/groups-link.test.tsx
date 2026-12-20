import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { en } from '../src/i18n/en';
import { expectHeading, resetAll } from './helpers';
import { renderAt } from './render-at';
import { world } from './world';

afterEach(async () => {
  await resetAll();
});

/** A plain click: user-event does not follow a header link in jsdom (see tab-back.test.tsx). */
function tap(link: HTMLElement) {
  fireEvent.click(link);
}

describe('A direct way back to the group list', () => {
  it('the group name on Balances goes to Your groups, past any earlier screens', async () => {
    await world({ name: 'Flat 12' }).save();
    const router = renderAt('/activity');
    await expectHeading({ level: 1, name: en.common.activity });
    await router.navigate('/group');

    tap(
      await within(screen.getByRole('banner')).findByRole('link', {
        name: en.common.yourGroupsFrom('Flat 12'),
      }),
    );

    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });

  it('More has a Your groups row that goes to the group list', async () => {
    await world().save();
    const router = renderAt('/more');
    await expectHeading({ level: 1, name: en.common.moreText });

    tap(await screen.findByRole('link', { name: en.common.yourGroups }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });
});
