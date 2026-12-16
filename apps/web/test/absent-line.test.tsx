import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { en } from '../src/i18n/en';
import { absentLine } from '../src/screens/expenses/absent';

describe('the red line under a member who is not in the group on the date', () => {
  it('shows "Left 5 Jun", and a screen reader hears why', () => {
    const { container } = render(<p>{absentLine('5 Jun')}</p>);
    expect(container).toHaveTextContent('Left 5 Jun, before this date');
    expect(container.querySelector('.sr-only')).toHaveTextContent(en.sheets.split.leftBefore);
  });

  it('says the member was not in the group yet', () => {
    const { container } = render(<p>{absentLine(null)}</p>);
    expect(container).toHaveTextContent(en.sheets.split.notInGroup);
  });
});
