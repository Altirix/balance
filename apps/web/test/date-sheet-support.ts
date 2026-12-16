import { fireEvent, screen, within } from '@testing-library/react';
import { longDay } from '../src/screens/expenses/MonthCalendar';
import { t } from '../src/i18n';

const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/**
 * Picks a day on a form: the row (Date by default, or First date, Ends) opens its sheet, the month
 * moves there, Use.
 */
export async function pickFormDate(day: string, label: string = t.common.date): Promise<void> {
  fireEvent.click(screen.getByLabelText(label));
  await pickInSheet(label, day);
}

/** Picks a day on the open date sheet titled `title`. */
export async function pickInSheet(title: string, day: string): Promise<void> {
  const sheet = await screen.findByRole('dialog', { name: title });
  const want = MONTH.format(new Date(`${day.slice(0, 7)}-01T00:00:00Z`));
  for (let i = 0; i < 240; i++) {
    const shown = within(sheet).getByRole('heading', { level: 3 }).textContent ?? '';
    if (shown === want) break;
    const later = Date.parse(`1 ${shown}`) < Date.parse(`1 ${want}`);
    const nav = later ? t.search.dateSheet.next : t.search.dateSheet.previous;
    fireEvent.click(within(sheet).getByRole('button', { name: nav }));
  }
  const days = within(sheet).getByRole('table');
  fireEvent.click(within(days).getByRole('button', { name: longDay(day) }));
  fireEvent.click(within(sheet).getByRole('button', { name: /^Use / }));
}
