import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '../src/i18n/en';

/*
 * The Category row of the expense form's Details card (B3): one button, "Category: Food, change",
 * that shows the chosen category and opens the category sheet.
 */

const label = en.common.category;

/** The row, once it shows `name` ("Utilities › Water"). */
export const chosenCategory = (name: string) =>
  screen.getByRole('button', { name: en.categories.picker.trigger(label, name) });

/** The row, whatever it shows. */
export const categoryRow = () =>
  screen.getByRole('button', { name: new RegExp(`^${label}: .*, change$`) });

/** The row, found once the form has loaded. */
export const findCategoryRow = () =>
  screen.findByRole('button', { name: new RegExp(`^${label}: .*, change$`) });

/**
 * Taps `row` and waits for the category sheet. The sheet's code loads on first use, so a test
 * that read the list at once would only pass after another test had loaded it (TR8).
 */
export async function openCategorySheet(
  row: HTMLElement,
  user: { click: (element: Element) => Promise<void> } = userEvent,
): Promise<HTMLElement> {
  await user.click(row);
  return screen.findByRole('listbox', { name: en.categories.picker.chooser(label) });
}
