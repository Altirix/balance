import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ProjectionState } from '@balance/core';
import { byOftenSplit, leftBefore, splitCounts } from '../src/features/expenses/split-people';
import { personChips } from '../src/components/form/AddChips';
import { en } from '../src/i18n/en';
import { AddToSplitSheet } from '../src/components/form/AddToSplitSheet';

const c = en.sheets.split;

describe('split people', () => {
  it('orders by how often each was split with, keeping the order on a tie', () => {
    const counts = new Map([
      ['b', 3],
      ['d', 3],
      ['c', 1],
    ]);
    expect(byOftenSplit(['a', 'b', 'c', 'd'], counts)).toEqual(['b', 'd', 'c', 'a']);
  });

  it('counts the expenses each member shares with me', () => {
    const exp = (deleted: boolean, ...shares: [string, number][]) => ({
      deleted,
      data: { shares: shares.map(([member_id, amount]) => ({ member_id, amount })) },
    });
    const state = {
      expenses: {
        a: exp(false, ['me', 5], ['ana', 5], ['ben', 0]),
        b: exp(false, ['me', 5], ['ana', 5], ['ben', 5]),
        c: exp(true, ['me', 5], ['ben', 5]),
        d: exp(false, ['ana', 5], ['ben', 5]),
      },
    } as unknown as Pick<ProjectionState, 'expenses'>;
    expect(Object.fromEntries(splitCounts(state, 'me'))).toEqual({ ana: 2, ben: 1 });
  });

  it('makes a chip of each member with their tone and how often they split with me', () => {
    const members = [
      { id: 'ana', name: 'Ana' },
      { id: 'ben', name: 'Ben' },
    ];
    const chips = personChips(members, new Map([['ben', 3]]), new Map([['ana', 2]]));
    expect(chips).toEqual([
      { id: 'ana', name: 'Ana', tone: 0, count: 2 },
      { id: 'ben', name: 'Ben', tone: 3, count: 0 },
    ]);
  });

  it('finds the day a member left before a date', () => {
    const state = {
      members: {
        rui: {
          data: {
            periods: [
              { join_date: '2025-01-01', leave_date: '2025-03-01' },
              { join_date: '2025-05-01', leave_date: '2025-06-05' },
            ],
          },
        },
      },
    } as unknown as Pick<ProjectionState, 'members'>;
    expect(leftBefore(state, 'rui', '2025-06-20')).toBe('2025-06-05');
    expect(leftBefore(state, 'rui', '2025-04-01')).toBe('2025-03-01');
    expect(leftBefore(state, 'rui', '2025-05-10')).toBeNull();
    expect(leftBefore(state, 'rui', '2024-12-01')).toBeNull();
    expect(leftBefore(state, 'nobody', '2025-05-10')).toBeNull();
  });
});

describe('Add to the split sheet', () => {
  it('ticks people, or everyone not in the split, and adds them in order', async () => {
    const members = ['Jonas', 'Rui', 'Sofia', 'Bea'].map((name) => ({ id: name, name }));
    const onAdd = vi.fn();
    render(
      <AddToSplitSheet
        people={personChips(members, new Map(), new Map([['Jonas', 9]]))}
        returnRef={createRef()}
        onAdd={onAdd}
        onClose={() => undefined}
      />,
    );
    const sheet = screen.getByRole('dialog', { name: c.addTitle });
    expect(sheet).toHaveAccessibleDescription(c.notIn(4));
    expect(within(sheet).getByText(c.splitWithYou(9))).toBeVisible();
    const add = screen.getByRole('button', { name: c.addPeople(0) });
    expect(add).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox', { name: /^Rui/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /^Jonas/ }));
    await userEvent.click(screen.getByRole('button', { name: c.addPeople(2) }));
    expect(onAdd).toHaveBeenLastCalledWith(['Jonas', 'Rui']);

    await userEvent.click(screen.getByRole('checkbox', { name: new RegExp(c.everyoneNotIn) }));
    expect(screen.getByRole('button', { name: c.addPeople(4) })).toBeEnabled();
    await userEvent.type(screen.getByRole('searchbox', { name: c.search }), 'so');
    expect(within(sheet).getAllByRole('checkbox')).toHaveLength(1);
    await userEvent.type(screen.getByRole('searchbox', { name: c.search }), 'zz');
    expect(screen.getByText(en.common.noMatch)).toBeVisible();
  });
});
