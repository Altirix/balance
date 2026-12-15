import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PresetRecord } from '@balance/core';
import { afterEach, describe, expect, it } from 'vitest';
import {
  presetOnLine,
  withCount,
  withPeople,
  withPreset,
} from '../src/features/expenses/item-people';
import type { ItemLineDraft } from '../src/features/expenses/split-draft';
import { en } from '../src/i18n/en';
import { resetAll } from './helpers';
import { chooseFor, itemSheet, openEmptyItemEditor, typeItem } from './item-editor-support';

afterEach(resetAll);

const w = en.sheets.item.who;
const it_ = en.sheets.items;

/** Opens Pizza's sheet and gives its Who had it card. */
async function whoOf(name: string, user = userEvent.setup()) {
  await user.click(screen.getByRole('button', { name: it_.editName(name) }));
  return within(within(itemSheet()).getByRole('region', { name: w.title }));
}

describe('the item sheet: Who had it', () => {
  it('lists only the people who had it, with × on a single item, and adds people from chips', async () => {
    const user = userEvent.setup();
    await openEmptyItemEditor(user);
    await typeItem('Pizza', '30.00', user);
    await chooseFor('Ana', user);
    await user.click(screen.getByRole('button', { name: /^Pizza, / }));
    let who = await whoOf('Pizza', user);
    expect(who.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['AAna']);
    expect(who.getByRole('button', { name: w.remove('Ana') })).toBeVisible();

    await user.click(who.getByRole('button', { name: w.add }));
    await user.click(who.getByRole('button', { name: w.addOneLabel('Ben') }));
    // Two people: each has − n +, and the × is gone.
    expect(who.queryByRole('button', { name: w.remove('Ana') })).toBeNull();
    await user.click(who.getByRole('button', { name: w.more('Ben') }));
    expect(who.getByLabelText(w.count('Ben'))).toHaveTextContent('2');
    // − at 1 takes Ana off.
    await user.click(who.getByRole('button', { name: w.less('Ana') }));
    expect(who.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringMatching(/^BBen/),
    ]);
    await user.click(within(itemSheet()).getByRole('button', { name: en.common.done }));
    expect(screen.getByRole('button', { name: /^Pizza, / })).toHaveAccessibleName(
      'Pizza, £ 30.00, shared by Ben',
    );
    // Alone on a single item, Ben has a × again.
    who = await whoOf('Pizza', user);
    expect(who.getByRole('button', { name: w.remove('Ben') })).toBeVisible();
  });

  it('opens "All N members…" past three, worded for the item', async () => {
    const user = userEvent.setup();
    await openEmptyItemEditor(user);
    await typeItem('Pizza', '30.00', user);
    const who = await whoOf('Pizza', user);
    await user.click(who.getByRole('button', { name: w.add }));
    await user.click(who.getByRole('button', { name: en.sheets.split.allMembers(4) }));
    const sheet = within(await screen.findByRole('dialog', { name: w.title }));
    expect(sheet.getByText(w.notHad(4))).toBeVisible();
    await user.click(sheet.getByRole('checkbox', { name: new RegExp(`^${w.everyoneNot}`) }));
    await user.click(sheet.getByRole('button', { name: en.sheets.split.addPeople(4) }));
    expect(who.getAllByRole('listitem')).toHaveLength(4);
  });
});

const line = (patch: Partial<ItemLineDraft> = {}): ItemLineDraft => ({
  id: 'l1',
  name: 'Wine',
  price: '20.00',
  assignees: [],
  ...patch,
});
const preset = (id: string, parts: Record<string, number>): PresetRecord =>
  ({
    id,
    data: {
      name: id,
      split: {
        method: 'percent',
        inputs: {
          participants: Object.entries(parts).map(([member_id, basis_points]) => ({
            member_id,
            basis_points,
          })),
        },
      },
    },
  }) as unknown as PresetRecord;

describe('who had an item, as data', () => {
  const order = ['a', 'b', 'c', 'd'];

  it('shares an item as a preset splits, in whole counts, among members who can have it', () => {
    const double = preset('Ana pays double', { a: 5000, b: 2500, c: 2500 });
    expect(withPreset(line(), double, order)).toEqual({
      assignees: ['a', 'b', 'c'],
      weights: { a: 2 },
    });
    expect(withPreset(line(), double, ['b', 'c'])).toEqual({ assignees: ['b', 'c'], weights: {} });
    expect(withPreset(line(), preset('x', { z: 10000 }), order)).toBeNull();
  });

  it('names the preset an item is shared by, at any scale of counts', () => {
    const double = preset('Ana pays double', { a: 5000, b: 2500, c: 2500 });
    const even = preset('Even', { a: 5000, b: 5000 });
    const shared = line({ assignees: ['a', 'b', 'c'], weights: { a: 4, b: 2, c: 2 } });
    expect(presetOnLine(shared, [even, double], order)?.id).toBe('Ana pays double');
    expect(presetOnLine(line({ assignees: ['a', 'b'] }), [even, double], order)?.id).toBe('Even');
    expect(presetOnLine(line({ assignees: ['a'] }), [even], order)).toBeUndefined();
  });

  it('keeps people in group order, and a count of 1 needs no weight', () => {
    const added = withPeople(line({ assignees: ['c'] }), ['a'], order);
    expect(added.assignees).toEqual(['a', 'c']);
    const two = withCount(line({ ...added }), 'a', 2);
    expect(two.weights).toEqual({ a: 2 });
    expect(withCount(line({ ...two }), 'a', 1).weights).toEqual({});
    expect(withCount(line({ ...two }), 'a', 0)).toEqual({ assignees: ['c'], weights: {} });
  });
});
