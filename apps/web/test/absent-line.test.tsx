import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { en } from '../src/i18n/en';
import { AbsentWho } from '../src/components/form/absent';

const lineOf = (absent: ReadonlyMap<string, string | null>) =>
  render(<AbsentWho name="Ana" id="a" absent={absent} />).container.querySelector(
    '.split-line__left',
  );

describe('the red line under a member who is not in the group on the date', () => {
  it('shows "Left 5 Jun", and a screen reader hears why', () => {
    const line = lineOf(new Map([['a', '5 Jun']]));
    expect(line).toHaveTextContent('Left 5 Jun, before this date');
    expect(line?.querySelector('.sr-only')).toHaveTextContent(en.sheets.split.leftBefore);
  });

  it('says the member was not in the group yet', () => {
    expect(lineOf(new Map([['a', null]]))).toHaveTextContent(en.sheets.split.notInGroup);
  });

  it('shows no line for a member in the group', () => {
    expect(lineOf(new Map())).toBeNull();
  });
});
