import { screen } from '@testing-library/react';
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
