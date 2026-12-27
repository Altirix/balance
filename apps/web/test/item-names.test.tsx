import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { liveItemNames } from '@balance/core';
import { setItemNames } from '../src/features/item-names';
import { loadState } from '../src/group/local';
import { en } from '../src/i18n/en';
import { outboxEvents } from './expenses-support';
import { resetAll } from './helpers';
import { renderAt } from './render-at';
import { world } from './world';

afterEach(resetAll);

const s = en.itemNames;
const save = () => userEvent.click(screen.getByRole('button', { name: s.save }));

async function withTowels() {
  const g = await world().save();
  await setItemNames(g.who, [{ printed_name: 'KS TWL', name: 'Paper towels' }]);
  return {
    g,
    names: async () =>
      liveItemNames(await loadState(g.groupId)).map(({ data }) => [data.printed_name, data.name]),
  };
}

async function openTowels() {
  renderAt('/more/item-names');
  await userEvent.click(
    await screen.findByRole('link', { name: s.edit('Paper towels', 'KS TWL') }),
  );
  return screen.findByLabelText(s.receiptName);
}

describe("the group's item names", () => {
  it('lists each readable name with its receipt name', async () => {
    await withTowels();
    renderAt('/more/item-names');

    const list = await screen.findByRole('list', { name: s.listLabel });

    const [row] = within(list).getAllByRole('link');
    expect(row).toHaveTextContent('Paper towels');
    expect(row).toHaveTextContent('KS TWL');
  });

  it('adds a name', async () => {
    const { names } = await withTowels();
    renderAt('/more/item-names');

    await userEvent.click(await screen.findByRole('button', { name: s.add }));
    await userEvent.type(await screen.findByLabelText(s.receiptName), 'FLAMIN CHICK');
    await userEvent.type(screen.getByLabelText(s.readableName), 'Hot chicken');
    await save();

    expect(await screen.findByText(s.saved('Hot chicken'))).toBeVisible();
    expect(await names()).toContainEqual(['FLAMIN CHICK', 'Hot chicken']);
  });

  it('moves the name to a changed receipt name', async () => {
    const { names } = await withTowels();
    const printed = await openTowels();

    await userEvent.clear(printed);
    await userEvent.type(printed, 'KS TOWEL 12');
    await save();

    await screen.findByText(s.saved('Paper towels'));
    expect(await names()).toEqual([['KS TOWEL 12', 'Paper towels']]);
  });

  it('deletes a name', async () => {
    const { names } = await withTowels();
    await openTowels();

    await userEvent.click(screen.getByRole('button', { name: s.remove('Paper towels') }));
    await userEvent.click(await screen.findByRole('button', { name: s.confirmYes }));

    expect(await screen.findByText(s.deleted('Paper towels'))).toBeVisible();
    expect(await names()).toEqual([]);
  });

  it('refuses a receipt name that the list has, however it is typed', async () => {
    await withTowels();
    const before = await outboxEvents();
    renderAt('/more/item-names/new');

    await userEvent.type(await screen.findByLabelText(s.receiptName), 'ks  twl');
    await userEvent.type(screen.getByLabelText(s.readableName), 'Towels');
    await save();

    expect(screen.getByText(s.duplicate)).toBeVisible();
    expect(await outboxEvents()).toHaveLength(before.length);
  });
});
