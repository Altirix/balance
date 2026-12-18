import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, describe, expect, it } from 'vitest';
import { MAX_PRESET_NAME_LENGTH } from '@balance/schema';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { createPreset, deletePreset } from '../src/features/presets';
import { saveMember } from '../src/group/queue';
import { loadState } from '../src/group/local';
import { en } from '../src/i18n/en';
import { seedBalancesGroup, type Seeded } from './balances-seed';
import { outboxEvents } from './expenses-support';
import { pickFormDate } from './date-sheet-support';
import { addEveryoneToSplit, resetAll, expectHeading, chooseOption } from './helpers';

afterEach(resetAll);

const p = en.presets;
const e = en.expenses;

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

async function seedFlat(): Promise<Seeded & { who: { groupId: string; memberId: string } }> {
  const seeded = await seedBalancesGroup({ names: ['Ana', 'Ben', 'Chloe'] });
  return { ...seeded, who: { groupId: seeded.groupId, memberId: seeded.ids.Ana as string } };
}

/** Percent preset: Ana 50, Ben 30, Chloe 20. */
/** Opens the compact preset field and picks one preset by name. */
async function choosePreset(name: string) {
  await userEvent.click(screen.getByRole('button', { name: /^Preset:/ }));
  await userEvent.click(
    within(await screen.findByRole('group', { name: en.common.presets })).getByRole('button', {
      name,
    }),
  );
}

async function savePercentPreset(g: Awaited<ReturnType<typeof seedFlat>>, name = 'Rent 50/30/20') {
  return createPreset(g.who, {
    name,
    split: {
      method: 'percent',
      inputs: {
        participants: [
          { member_id: g.ids.Ana as never, basis_points: 5000 },
          { member_id: g.ids.Ben as never, basis_points: 3000 },
          { member_id: g.ids.Chloe as never, basis_points: 2000 },
        ],
      },
    },
  });
}

/** Chloe's last day is 15 Nov 2025. */
async function chloeLeaves(g: Awaited<ReturnType<typeof seedFlat>>) {
  const state = await loadState(g.groupId);
  const chloe = state.members[g.ids.Chloe as string];
  if (chloe === undefined) throw new Error('no Chloe');
  await saveMember(g.who, chloe, {
    type: 'member.period_changed',
    payload: { periods: [{ join_date: '2025-09-01', leave_date: '2025-11-15' }] },
  });
}

const setDate = pickFormDate;

describe('preset screens', () => {
  it('shows the Presets card with New preset as a row and the hint', async () => {
    await seedFlat();
    const router = renderAt('/more/presets');
    expect(await screen.findByText(p.hint)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: en.common.newPreset }));
    expect(router.state.location.pathname).toBe('/more/presets/new');
  });

  it('is linked from More', async () => {
    await seedFlat();
    renderAt('/more');
    await userEvent.click(await screen.findByRole('link', { name: en.common.presets }));
    await expectHeading({ level: 1, name: en.common.presets });
  });

  it('lists presets with their rows and leaves out deleted ones', async () => {
    const g = await seedFlat();
    await savePercentPreset(g, 'Rent');
    await savePercentPreset(g, 'Old');
    const state = await loadState(g.groupId);
    const old = Object.values(state.presets).find((x) => x.data.name === 'Old');
    if (old === undefined) throw new Error('no preset');
    await deletePreset(g.who, old);

    renderAt('/more/presets');
    const list = await screen.findByRole('list', { name: p.listLabel });
    const rows = within(list).getAllByRole('link');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('Rent');
    expect(rows[0]).toHaveTextContent('Ana 50%, Ben 30%, Chloe 20%');
  });

  it('creates a Shares preset, one share each by default (D50)', async () => {
    await seedFlat();
    renderAt('/more/presets/new');
    await userEvent.type(await screen.findByLabelText(en.common.name), 'Nights');
    // Presets hold shares only: no choice of method.
    expect(screen.queryByRole('radio', { name: p.methodPercent })).not.toBeInTheDocument();
    const ana = screen.getByLabelText(e.split.weightLabel('Ana'));
    expect(ana).toHaveValue('1');
    await userEvent.clear(ana);
    await userEvent.type(ana, '3');
    await userEvent.click(screen.getByRole('button', { name: en.common.savePreset }));
    expect(await screen.findByText(p.saved('Nights'))).toBeVisible();
    const [event] = await outboxEvents();
    expect(event).toMatchObject({
      type: 'preset.created',
      payload: { split: { method: 'weight' } },
    });
  });

  it('saves Equal as one share each, for the members in the split', async () => {
    await seedFlat();
    renderAt('/more/presets/new');
    await userEvent.type(await screen.findByLabelText(en.common.name), 'Even');
    await userEvent.click(screen.getByRole('tab', { name: e.methods.equal }));
    await userEvent.click(screen.getByRole('button', { name: en.sheets.split.remove('Chloe') }));
    await userEvent.click(screen.getByRole('button', { name: en.common.savePreset }));
    expect(await screen.findByText(p.saved('Even'))).toBeVisible();
    const [event] = await outboxEvents();
    const participants = (event?.payload as { split: { inputs: { participants: unknown[] } } })
      .split.inputs.participants;
    expect(participants).toHaveLength(2);
    expect(participants[0]).toMatchObject({ thousandths: 1000 });
  });

  it('asks for a name before it saves', async () => {
    await seedFlat();
    renderAt('/more/presets/new');
    await userEvent.click(await screen.findByRole('button', { name: en.common.savePreset }));
    expect(screen.getByText(p.form.errorName(MAX_PRESET_NAME_LENGTH))).toBeVisible();
    expect(screen.getByText(p.form.fixErrors)).toBeVisible();
    expect(screen.getByLabelText(en.common.name)).toHaveFocus();
    expect(await outboxEvents()).toHaveLength(0);
  });

  it('opens a percent preset as Shares and keeps it percent until the shares change', async () => {
    const g = await seedFlat();
    await savePercentPreset(g, 'Rent');
    renderAt('/more/presets');
    await userEvent.click(await screen.findByRole('link', { name: p.edit('Rent') }));
    const ana = await screen.findByLabelText(e.split.weightLabel('Ana'));
    expect(ana).toHaveValue('50');
    expect(screen.getByLabelText(e.split.weightLabel('Ben'))).toHaveValue('30');
    await userEvent.click(screen.getByRole('button', { name: en.common.savePreset }));
    expect(await screen.findByText(p.saved('Rent'))).toBeVisible();
    let events = await outboxEvents();
    expect(events[1]).toMatchObject({ payload: { split: { method: 'percent' } } });

    await userEvent.click(await screen.findByRole('link', { name: p.edit('Rent') }));
    const again = await screen.findByLabelText(e.split.weightLabel('Ana'));
    await userEvent.clear(again);
    await userEvent.type(again, '60');
    await userEvent.click(screen.getByRole('button', { name: en.common.savePreset }));
    expect(await screen.findByText(p.saved('Rent'))).toBeVisible();
    events = await outboxEvents();
    expect(events[2]).toMatchObject({ payload: { split: { method: 'weight' } } });
  });

  it('refuses a name that another preset has', async () => {
    const g = await seedFlat();
    await savePercentPreset(g, 'Rent');
    renderAt('/more/presets/new');
    await userEvent.type(await screen.findByLabelText(en.common.name), 'rent');
    expect(screen.getByText(p.form.errorDuplicate)).toBeVisible();
  });

  it('edits a preset with preset.updated and deletes it after a confirm step', async () => {
    const g = await seedFlat();
    await savePercentPreset(g, 'Rent');
    renderAt('/more/presets');
    await userEvent.click(await screen.findByRole('link', { name: p.edit('Rent') }));
    const name = await screen.findByLabelText(en.common.name);
    await userEvent.clear(name);
    await userEvent.type(name, 'Rent now');
    await userEvent.click(screen.getByRole('button', { name: en.common.savePreset }));
    expect(await screen.findByText(p.saved('Rent now'))).toBeVisible();
    const events = await outboxEvents();
    expect(events[1]).toMatchObject({
      type: 'preset.updated',
      base_version: 1,
      payload: { name: 'Rent now' },
    });

    await userEvent.click(screen.getByRole('link', { name: p.edit('Rent now') }));
    await userEvent.click(await screen.findByRole('button', { name: p.remove('Rent now') }));
    const sheet = await screen.findByRole('alertdialog', { name: p.confirmTitle });
    expect(sheet).toHaveTextContent(p.confirmBody);
    await userEvent.click(within(sheet).getByRole('button', { name: en.common.keepIt }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: p.remove('Rent now') }));
    await userEvent.click(screen.getByRole('button', { name: p.confirmYes }));
    expect(await screen.findByText(p.deleted('Rent now'))).toBeVisible();
    expect((await outboxEvents())[2]).toMatchObject({ type: 'preset.deleted' });
  });
});

describe('preset in the expense form', () => {
  it('fills the split, warns about a member who left, and saves preset_id', async () => {
    const g = await seedFlat();
    const presetId = await savePercentPreset(g);
    await chloeLeaves(g);
    renderAt('/group/add');
    await userEvent.type(await screen.findByLabelText(en.common.amount), '48.00');
    await userEvent.type(screen.getByLabelText(en.common.description), 'Rent');
    await setDate('2025-11-20');
    await choosePreset('Rent 50/30/20');

    const notes = screen.getByRole('status', { name: p.picker.warningsLabel });
    expect(notes).toHaveTextContent(/Chloe is not active on 20 Nov.* left out of the split/);
    expect(notes).toHaveTextContent(p.picker.percentRescaled);
    const shares = screen.getByRole('list', { name: en.sheets.split.rows });
    expect(shares).toHaveTextContent('Ana');
    expect(shares).toHaveTextContent('£ 30.00');
    expect(shares).toHaveTextContent('£ 18.00');
    expect(shares).not.toHaveTextContent('Chloe');

    // The date moves back to a day when Chloe was active: the preset applies without notes.
    await setDate('2025-11-10');
    await waitFor(() =>
      expect(screen.queryByRole('status', { name: p.picker.warningsLabel })).toBeNull(),
    );
    expect(screen.getByRole('list', { name: en.sheets.split.rows })).toHaveTextContent('£ 9.60');
    await setDate('2025-11-20');

    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(3));
    const created = (await outboxEvents())[2];
    expect(created).toMatchObject({
      type: 'expense.created',
      payload: {
        preset_id: presetId,
        split: {
          method: 'percent',
          inputs: { participants: [{ basis_points: 6250 }, { basis_points: 3750 }] },
        },
      },
    });
  });

  it('falls back to an equal split when no member of the preset is active', async () => {
    const g = await seedFlat();
    await createPreset(g.who, {
      name: 'Chloe only',
      split: {
        method: 'weight',
        inputs: { participants: [{ member_id: g.ids.Chloe as never, thousandths: 1000 }] },
      },
    });
    await chloeLeaves(g);
    renderAt('/group/add');
    await userEvent.type(await screen.findByLabelText(en.common.amount), '10.00');
    await setDate('2025-11-20');
    await choosePreset('Chloe only');
    expect(screen.getByRole('status', { name: p.picker.warningsLabel })).toHaveTextContent(
      p.picker.fallbackEqual,
    );
    expect(screen.getByRole('list', { name: en.sheets.split.rows })).toHaveTextContent('£5.00');
  });

  it('lets the person edit the split from the preset, and then stops re-applying it', async () => {
    const g = await seedFlat();
    await savePercentPreset(g);
    renderAt('/group/add');
    await userEvent.type(await screen.findByLabelText(en.common.amount), '100.00');
    await choosePreset('Rent 50/30/20');
    // The percent preset shows as Shares with the same numbers (D50), on the form's split card.
    expect(screen.getByRole('tab', { name: e.methods.weight })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    const ana = screen.getByLabelText(e.split.weightLabel('Ana'));
    expect(ana).toHaveValue('50');
    await userEvent.clear(ana);
    await userEvent.type(ana, '40');
    const chloe = screen.getByLabelText(e.split.weightLabel('Chloe'));
    await userEvent.clear(chloe);
    await userEvent.type(chloe, '30');

    expect(screen.getByText(p.picker.editedNote('Rent 50/30/20'))).toBeVisible();
    await setDate('2025-10-01');
    expect(screen.getByRole('list', { name: en.sheets.split.rows })).toHaveTextContent('£ 40.00');
  });

  it('warns softly when a payer is not active on the date, and still saves', async () => {
    const g = await seedFlat();
    await chloeLeaves(g);
    renderAt('/group/add');
    await userEvent.type(await screen.findByLabelText(en.common.amount), '9.00');
    await userEvent.type(screen.getByLabelText(en.common.description), 'Late bill');
    await setDate('2025-11-20');
    // Everyone on that date leaves Chloe out, so there is no warning yet.
    await addEveryoneToSplit();
    expect(screen.queryByText(/not active on 20 Nov/)).toBeNull();
    await chooseOption(screen.getByLabelText(en.common.paidBy), 'Chloe');
    expect(screen.getByText(/^Chloe is not active on 20 Nov.*You can still save/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(2));
  });

  it('saves a Shares split as a preset from the Preset menu, and only Shares', async () => {
    await seedFlat();
    renderAt('/group/add');
    await addEveryoneToSplit();
    await userEvent.type(await screen.findByLabelText(en.common.amount), '100.00');
    const pill = () => screen.getByRole('button', { name: /^Preset:/ });
    const saveSplit = p.picker.saveSplit;
    // Board AddExpenseMore: "Preset ▾" opens the menu over the card; Equal and Shares can be
    // saved, Exact cannot.
    await userEvent.click(pill());
    expect(await screen.findByRole('button', { name: saveSplit })).toBeEnabled();
    expect(screen.getByRole('list', { name: en.sheets.split.rows })).toBeVisible();
    await userEvent.click(pill());
    await userEvent.click(screen.getByRole('tab', { name: e.methods.exact }));
    await userEvent.click(pill());
    expect(screen.queryByRole('button', { name: saveSplit })).toBeNull();
    await userEvent.click(pill());
    await userEvent.click(screen.getByRole('tab', { name: e.methods.weight }));

    for (const [name, value] of [
      ['Ana', '50'],
      ['Ben', '30'],
      ['Chloe', '20'],
    ] as const) {
      const field = screen.getByLabelText(e.split.weightLabel(name));
      await userEvent.clear(field);
      await userEvent.type(field, value);
    }
    await userEvent.click(pill());
    await userEvent.click(screen.getByRole('button', { name: saveSplit }));
    await userEvent.type(screen.getByLabelText(p.saveAs.nameLabel), 'Flat split');
    await userEvent.click(screen.getByRole('button', { name: en.common.savePreset }));

    expect(await screen.findByText(p.saveAs.saved('Flat split'))).toBeVisible();
    const [event] = await outboxEvents();
    expect(event).toMatchObject({
      type: 'preset.created',
      payload: { name: 'Flat split', split: { method: 'weight' } },
    });
    const saved = await screen.findByRole('button', { name: 'Flat split' });
    expect(saved).toHaveAttribute('aria-pressed', 'false');
    expect(saved).toHaveAccessibleDescription(p.picker.lineRatio(['50', '30', '20']));
  });

  it('saves an Equal split as one share each, and says how each preset splits', async () => {
    const g = await seedFlat();
    await savePercentPreset(g, 'Ana and Ben');
    renderAt('/group/add');
    await addEveryoneToSplit();
    await userEvent.type(await screen.findByLabelText(en.common.amount), '30.00');
    await userEvent.click(screen.getByRole('button', { name: /^Preset:/ }));
    await userEvent.click(await screen.findByRole('button', { name: p.picker.saveSplit }));
    await userEvent.type(screen.getByLabelText(p.saveAs.nameLabel), 'Everyone');
    await userEvent.click(screen.getByRole('button', { name: en.common.savePreset }));
    expect(await screen.findByRole('button', { name: 'Everyone' })).toHaveAccessibleDescription(
      p.picker.lineEqualAll,
    );
    expect((await outboxEvents()).at(-1)).toMatchObject({
      type: 'preset.created',
      payload: {
        split: {
          method: 'weight',
          inputs: {
            participants: [{ thousandths: 1000 }, { thousandths: 1000 }, { thousandths: 1000 }],
          },
        },
      },
    });
    // Escape closes the menu and gives focus back to the pill.
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('group', { name: en.common.presets })).toBeNull();
    expect(screen.getByRole('button', { name: /^Preset:/ })).toHaveFocus();
    // One share each opens on the Equal tab.
    await userEvent.click(screen.getByRole('tab', { name: e.methods.weight }));
    await choosePreset('Everyone');
    expect(screen.getByRole('tab', { name: e.methods.equal })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });
});
