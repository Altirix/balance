import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { en } from '../src/i18n/en';
import {
  addExtra,
  chooseFor,
  itemSheet,
  openEmptyItemEditor,
  typeItem,
} from './item-editor-support';

const it_ = en.sheets.items;

async function twoItems() {
  const user = userEvent.setup();
  await openEmptyItemEditor(user);
  await typeItem('Pizza', '30.00', user);
  await typeItem('Salad', '10.00', user);
  await chooseFor('Ana', user);
  await user.click(screen.getByRole('button', { name: /^Pizza, / }));
  return user;
}

describe('Assign items: changing items and the extras', () => {
  it('opens a typed item in its sheet, changes it, and deletes another', async () => {
    const user = await twoItems();
    await user.click(screen.getByRole('button', { name: it_.editName('Pizza') }));
    const sheet = within(itemSheet());
    const total = sheet.getByRole('textbox', { name: en.sheets.item.total });
    await user.clear(total);
    await user.type(total, '32.00');
    await user.click(sheet.getByRole('button', { name: en.common.done }));
    await user.click(screen.getByRole('button', { name: it_.editName('Salad') }));
    await user.click(within(itemSheet()).getByRole('button', { name: en.sheets.item.delete }));
    expect(screen.queryByRole('button', { name: /^Salad, / })).toBeNull();
    expect(screen.getByRole('button', { name: /^Pizza, / })).toHaveAccessibleName(
      'Pizza, £\u202f32.00, shared by Ana',
    );
    expect(screen.getByText(it_.count(1))).toBeVisible();
  });

  it('labels the card with what all the items add up to, and the chosen part over Done', async () => {
    await twoItems();
    // "Your items £40.00" on the card next to "Ana’s items £30.00" over Done read as a mismatch.
    const label = screen.getByRole('heading', { name: it_.itemsOf, level: 2 });
    expect(label.parentElement).toHaveTextContent(/£\s40\.00/);
    expect(screen.getByRole('status', { name: it_.summary })).toHaveTextContent(/items £\s30\.00$/);
  });

  it('adds up over Done what everyone chosen has', async () => {
    const user = await twoItems();
    await user.click(screen.getByRole('button', { name: 'Ben' }));
    await user.click(screen.getByRole('button', { name: /^Salad, / }));
    // Ana has the pizza (30.00) and half the salad, Ben the other half.
    const summary = screen.getByRole('status', { name: it_.summary });
    expect(summary).toHaveTextContent(/^2 people’s items £\s40\.00$/);
  });

  it('puts a tax rate on some items, and a tax and tip on top go over the amount', async () => {
    const user = await twoItems();
    await addExtra('tax', '', user);
    const rate = screen.getByLabelText(it_.rateLabel);
    await user.click(screen.getByRole('button', { name: it_.someItems }));
    // Some items starts on every item; the last one ticked cannot be unticked.
    await user.click(screen.getByRole('checkbox', { name: 'Pizza' }));
    expect(screen.getByRole('checkbox', { name: 'Salad' })).toBeDisabled();
    await user.type(screen.getByLabelText(it_.rateLabel), '20');
    expect(screen.getByLabelText(it_.amount(it_.extras.tax))).toHaveValue('2.00');
    expect(rate).not.toBeInTheDocument();
    // Ticking Pizza too works the amount out again from the rate.
    await user.click(screen.getByRole('checkbox', { name: 'Pizza' }));
    expect(screen.getByLabelText(it_.amount(it_.extras.tax))).toHaveValue('8.00');

    await closeCharge(user);
    await addExtra('tip', '4.00', user);
    await closeCharge(user);
    const taxRow = screen.getByRole('button', { name: /^Tax(?!,)/ });
    expect(taxRow).toHaveTextContent('20% on Pizza, Salad');
    expect(within(taxRow).getByText('8.00')).toBeVisible();
    // No amount typed: the items and extras make the amount, and Done stays on.
    expect(screen.getByRole('button', { name: it_.done })).toBeEnabled();
  });

  it('does not keep an extra whose amount was cleared', async () => {
    const user = await twoItems();
    await addExtra('discount', '2', user);
    await user.clear(screen.getByLabelText(it_.amount(it_.extras.discount)));
    await user.click(screen.getByRole('button', { name: /^Pizza, / }));
    expect(screen.queryByRole('button', { name: /^Discount/ })).toBeNull();
  });

  it('names each fee in its sheet, and keeps two fees as two rows', async () => {
    const user = await twoItems();
    await addExtra('service', '4.00', user);
    await user.type(screen.getByRole('textbox', { name: it_.feeName }), 'Service');
    await closeCharge(user);
    await addExtra('service', '', user);
    expect(screen.getByRole('textbox', { name: it_.feeName })).toHaveValue('');
    await user.type(screen.getByRole('textbox', { name: it_.feeName }), 'Bag fee');
    await user.type(screen.getByLabelText(it_.amount('Bag fee')), '0.40');
    await closeCharge(user);
    // 4.00 of the 40.00 of items: the rate shows on a fee shared by item value.
    expect(screen.getByRole('button', { name: /^Service\d/ })).toHaveTextContent(
      it_.withRate('10', it_.byValue),
    );
    expect(
      within(screen.getByRole('button', { name: /^Bag fee\d/ })).getByText('0.40'),
    ).toBeVisible();
  });
});

/** Closes the open charge sheet with its Done. */
async function closeCharge(user: ReturnType<typeof userEvent.setup>) {
  const sheet = screen.getByRole('dialog', { name: it_.charge });
  await user.click(within(sheet).getByRole('button', { name: en.common.done }));
}
