import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { en } from '../src/i18n/en';
import { outboxEvents } from './expenses-support';
import { resetAll } from './helpers';
import { renderAt } from './render-at';
import { world } from './world';

afterEach(resetAll);

/* The group's own switch works on every device, also where the browser has no notifications. */

const weekly = () => screen.findByRole('switch', { name: en.push.group.label });

describe('weekly reminders on the Notifications page', () => {
  it('turns them on for the group and keeps its name and time zone', async () => {
    const g = await world().save();
    renderAt('/more/notifications');
    expect(await weekly()).not.toBeChecked();

    await userEvent.click(await weekly());

    await waitFor(async () => expect(await weekly()).toBeChecked());
    expect((await outboxEvents()).map((e) => [e.type, e.entity_id, e.payload])).toEqual([
      [
        'group.updated',
        g.groupId,
        { name: 'Flat 12', time_zone: 'Europe/London', pay_reminders: true },
      ],
    ]);
  });

  it('turns them off again', async () => {
    const log = world();
    const settings = { name: 'Flat 12', time_zone: 'Europe/London' };
    log.add(log.groupId, 'group.updated', 'group', { ...settings, pay_reminders: true });
    await log.save();
    renderAt('/more/notifications');
    await waitFor(async () => expect(await weekly()).toBeChecked());

    await userEvent.click(await weekly());

    await waitFor(async () => expect(await weekly()).not.toBeChecked());
    expect((await outboxEvents()).map((e) => e.payload)).toEqual([
      { ...settings, pay_reminders: false },
    ]);
  });
});
