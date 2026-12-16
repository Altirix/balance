import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PresetRecord } from '@balance/core';
import { newId } from '@balance/schema';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { en } from '../src/i18n/en';
import {
  EDITOR_METHODS,
  newSplitDraft,
  type SplitDraft,
} from '../src/features/expenses/split-draft';
import {
  evaluatePayers,
  startSeveral,
  payerIdsOf,
  type PaidBy,
} from '../src/features/expenses/payers-draft';
import { PaidByField } from '../src/screens/expenses/PaidByField';
import { filterMembers } from '../src/screens/expenses/MemberTools';
import { SplitEditor } from '../src/screens/expenses/SplitEditor';
import PresetMenu from '../src/screens/presets/PresetMenu';
import { naturalCompare, sortPresets } from '../src/screens/presets/sort';

const e = en.expenses;
const s = e.split;

function makeMembers(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    id: newId(),
    name: `Member ${String(i + 1).padStart(2, '0')}`,
  }));
}

function renderEditor(n: number, overrides: Partial<SplitDraft> = {}, total: number | null = 3000) {
  const members = makeMembers(n);
  const ids = members.map((m) => m.id);
  const onApply = vi.fn();
  render(
    <SplitEditor
      initial={{ ...newSplitDraft(ids), ...overrides }}
      total={total}
      refund={false}
      currency="EUR"
      groupMemberIds={ids}
      members={members}
      methods={EDITOR_METHODS}
      membersHeading="Members"
      payerName="Member 01"
      onApply={onApply}
      onCancel={() => undefined}
    />,
  );
  return { members, ids, onApply };
}

describe('split editor with many members', () => {
  it('offers a filter and Everyone / No one above 10 members, not below', async () => {
    renderEditor(10);
    expect(screen.queryByRole('searchbox', { name: en.common.findAMember })).toBeNull();
    expect(screen.queryByRole('button', { name: s.everyone })).toBeNull();
  });

  it('filters rows by name and keeps hidden members ticked', async () => {
    renderEditor(30);
    expect(screen.getAllByRole('checkbox')).toHaveLength(30);
    await userEvent.type(
      screen.getByRole('searchbox', { name: en.common.findAMember }),
      'member 2',
    );
    // Member 20 to 29.
    expect(screen.getAllByRole('checkbox')).toHaveLength(10);
    expect(screen.getByText(s.selectedCount(30, 30))).toBeVisible();
    await userEvent.clear(screen.getByRole('searchbox', { name: en.common.findAMember }));
    await userEvent.type(screen.getByRole('searchbox', { name: en.common.findAMember }), 'zzz');
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.getByText(en.common.noMatch)).toBeVisible();
  });

  it('Everyone and No one change the whole list, and Apply follows', async () => {
    const { onApply } = renderEditor(30);
    const apply = screen.getByRole('button', { name: s.apply });
    await userEvent.click(screen.getByRole('button', { name: s.noOne }));
    expect(screen.getByText(s.selectedCount(0, 30))).toBeVisible();
    expect(screen.getAllByRole('checkbox').every((c) => !(c as HTMLInputElement).checked)).toBe(
      true,
    );
    expect(apply).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: s.everyone }));
    expect(screen.getByText(s.selectedCount(30, 30))).toBeVisible();
    expect(apply).toBeEnabled();
    await userEvent.click(apply);
    expect(onApply).toHaveBeenCalledTimes(1);
  });

  it('keeps the status and Apply in one bar that is not inside the member list', () => {
    renderEditor(30);
    const bar = screen.getByRole('status', { name: en.common.totalCheck }).parentElement;
    expect(bar).toHaveClass('split-bar');
    expect(within(bar as HTMLElement).getByRole('button', { name: s.apply })).toBeVisible();
  });
});

describe('several payers with many members', () => {
  function Harness({ n }: { n: number }) {
    const [members] = useState(() => makeMembers(n));
    const ids = members.map((m) => m.id);
    const [value, setValue] = useState<PaidBy>(() => ({
      payerId: ids[0] as string,
      payers: startSeveral(ids[0] as string),
    }));
    const several = payerIdsOf(value, ids).length > 1;
    const evaluation = several
      ? evaluatePayers(value.payers, { total: 6000, currency: 'EUR', groupMemberIds: ids })
      : null;
    return (
      <PaidByField
        value={value}
        evaluation={evaluation}
        total={6000}
        currency="EUR"
        groupMemberIds={ids}
        members={members}
        addable={members}
        pickerId="payer"
        error={null}
        onChange={setValue}
      />
    );
  }

  it('shows amount fields only for the people picked', async () => {
    render(<Harness n={12} />);
    const p = e.form.payers;
    // One payer so far: no amount field, and the empty field offers the 11 others.
    expect(screen.queryAllByLabelText(/amount paid/)).toHaveLength(0);
    const empty = screen.getByLabelText(en.common.addAPayer);
    expect(within(empty).getAllByRole('option')).toHaveLength(12);
    await userEvent.selectOptions(empty, 'Member 05');
    expect(screen.getAllByLabelText(/amount paid/)).toHaveLength(2);
    expect(screen.getByLabelText(p.amountLabel('Member 05'))).toHaveValue('30.00');
    expect(within(screen.getByLabelText(en.common.addAPayer)).getAllByRole('option')).toHaveLength(
      11,
    );
    await userEvent.click(screen.getByRole('button', { name: p.remove('Member 05') }));
    expect(screen.queryByLabelText(p.amountLabel('Member 05'))).toBeNull();
    expect(screen.queryAllByLabelText(/amount paid/)).toHaveLength(0);
  });
});

describe('preset picker', () => {
  const preset = (name: string): PresetRecord =>
    ({ id: newId(), data: { name }, deleted: false, version: 1 }) as unknown as PresetRecord;

  it('sorts names naturally', () => {
    expect(['Preset 10', 'Preset 2', 'Preset 1'].sort(naturalCompare)).toEqual([
      'Preset 1',
      'Preset 2',
      'Preset 10',
    ]);
    expect(sortPresets([preset('Preset 10'), preset('Preset 2')]).map((x) => x.data.name)).toEqual([
      'Preset 2',
      'Preset 10',
    ]);
  });

  it('lists the presets in natural order in the menu', async () => {
    const presets = Array.from({ length: 10 }, (_, i) => preset(`Preset ${i + 1}`));
    const onChoose = vi.fn();
    render(
      <PresetMenu
        presets={presets}
        chosenId={null}
        lineOf={() => ({ kind: 'equal-all' })}
        onChoose={onChoose}
        onSave={null}
        canSave={false}
      />,
    );
    const names = within(screen.getByRole('group', { name: en.common.presets }))
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual(Array.from({ length: 10 }, (_, i) => `Preset ${i + 1}`));
    await userEvent.click(screen.getByRole('button', { name: 'Preset 10' }));
    expect(onChoose).toHaveBeenCalledWith(presets[9]?.id);
  });
});

describe('filterMembers', () => {
  it('ignores case and surrounding spaces', () => {
    const list = [{ name: 'Ana' }, { name: 'Banana' }, { name: 'Ben' }];
    expect(filterMembers(list, '  AN ').map((m) => m.name)).toEqual(['Ana', 'Banana']);
    expect(filterMembers(list, '')).toHaveLength(3);
  });
});
