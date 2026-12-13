import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/** The sentence of an Activity row, read whole although its names are set in bold. */
function sentenceOf(li: HTMLElement): string {
  return li.querySelector('.activity-row__toggle, .activity-row__sentence')?.textContent ?? '';
}

/** The rows of the feed, newest first. */
export function activityRows(list: HTMLElement): HTMLElement[] {
  return within(list)
    .getAllByRole('listitem')
    .filter((li) => li.classList.contains('activity-row'));
}

/** The row whose sentence is exactly `sentence`. Throws when there is none. */
export function entryOf(list: HTMLElement, sentence: string): HTMLElement {
  const row = activityRows(list).find((li) => sentenceOf(li) === sentence);
  if (row === undefined) {
    throw new Error(
      `No activity row "${sentence}". Rows: ${activityRows(list).map(sentenceOf).join(' | ')}`,
    );
  }
  return row;
}

/** Every row that reads exactly `sentence`, newest first. */
export function entriesOf(list: HTMLElement, sentence: string): HTMLElement[] {
  return activityRows(list).filter((li) => sentenceOf(li) === sentence);
}

/** True when a row reads exactly `sentence`. */
export function hasEntry(list: HTMLElement, sentence: string): boolean {
  return activityRows(list).some((li) => sentenceOf(li) === sentence);
}

/** The feed list, once it shows. */
export function feedList(): Promise<HTMLElement> {
  return screen.findByRole('list', { name: 'Activity, newest first' });
}

/** Waits for the row, opens its change panel when it has one, and returns the row. */
export async function openEntry(sentence: string): Promise<HTMLElement> {
  const row = await waitFor(() =>
    entryOf(screen.getByRole('list', { name: 'Activity, newest first' }), sentence),
  );
  const toggle = within(row).queryByRole('button', { name: sentence, expanded: false });
  if (toggle !== null) await userEvent.click(toggle);
  return row;
}
