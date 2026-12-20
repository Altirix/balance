import { evaluatePayers } from '@balance/core';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { newId } from '@balance/schema';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { en } from '../src/i18n/en';
import { payerIdsOf, payersCard, startSeveral, type PaidBy } from '../src/features/expenses/form';
import { PayersCard } from '../src/components/form/PayersCard';

/*
 * Several payers in a big group, on the Paid by card the expense form uses (it took over from the
 * old PaidByField, whose test this replaces).
 */

const p = en.expenses.form.payers;

function Harness({ n }: { n: number }) {
  const [members] = useState(() =>
    Array.from({ length: n }, (_, i) => ({
      id: newId(),
      name: `Member ${String(i + 1).padStart(2, '0')}`,
    })),
  );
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
    <PayersCard
      {...payersCard(value, members, setValue)}
      evaluation={evaluation}
      total={6000}
      currency="EUR"
      addable={members}
      pickerId="payer"
      error={null}
      absent={new Map()}
      tones={new Map()}
    />
  );
}

describe('several payers with many members', () => {
  it('shows amount fields only for the people picked', async () => {
    render(<Harness n={12} />);
    // One payer so far: no amount field, and the card offers the others.
    expect(screen.queryAllByLabelText(/amount paid/)).toHaveLength(0);
    expect(screen.getByRole('group', { name: en.common.addAPayer })).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: p.addAsPayer('Member 02') }));

    expect(screen.getAllByLabelText(/amount paid/)).toHaveLength(2);
    expect(screen.getByLabelText(p.amountLabel('Member 02'))).toHaveValue('30.00');
    const offered = within(screen.getByRole('group', { name: en.common.addAPayer }));
    expect(offered.queryByRole('button', { name: p.addAsPayer('Member 02') })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: p.remove('Member 02') }));

    expect(screen.queryByLabelText(p.amountLabel('Member 02'))).toBeNull();
    expect(screen.queryAllByLabelText(/amount paid/)).toHaveLength(0);
  });
});
