import { MemberId, newId, type ScanDraft } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import type { ItemLineDraft } from '../src/features/expenses/split-draft';
import { scanFlags } from '../src/features/scan/flags';
import { scanDraftOf, type ScanHandOff } from '../src/features/scan/hand-off';
import { reviewFromScan } from '../src/features/scan/review';
import { formTaxChecks } from '../src/features/scan/tax-checks';
import { gbpDraft } from './scan-support';

const ana = MemberId.parse(newId());
const item = (name: string, line_minor: number, tax_code: string) => ({
  name,
  quantity: 1,
  unit_minor: line_minor,
  line_minor,
  tax_code,
});

/** A shop receipt with a 20% group A and a 0% group Z, as printed. */
const shop = (): ScanDraft =>
  gbpDraft({
    items: [item('Tea', 500, 'A'), item('PURINA', 300, 'Z'), item('Cake', 200, 'A')],
    tax_minor: 140,
    total_minor: 1140,
    tax_groups: [
      { code: 'A', rate: '20', net_minor: 700, tax_minor: 140 },
      { code: 'Z', rate: '0', net_minor: 300, tax_minor: 0 },
    ],
    item_count: 3,
  });

function reading(draft = shop()) {
  const review = reviewFromScan(draft, [], { date: '2026-12-15', payerId: ana, currency: 'GBP' });
  return { review, form: scanDraftOf(review, { groupMemberIds: [ana] }) };
}

const withLines = (form: ScanHandOff, edit: (lines: ItemLineDraft[]) => ItemLineDraft[]) => {
  const { split } = form.draft;
  const items = { ...split.items, lines: edit(split.items.lines) };
  return { ...form, draft: { ...form.draft, split: { ...split, items } } };
};

describe('tax and count checks of the form lines', () => {
  it('pass while the lines match the printed table and count', () => {
    const { review, form } = reading();
    expect(formTaxChecks(form, review)).toEqual({ checks: [], causes: {} });
  });

  it('name the line moved to the wrong tax group, and the group it fits', () => {
    const { review, form } = reading();
    const moved = withLines(form, (lines) =>
      lines.map((l) => (l.name === 'PURINA' ? { ...l, taxCode: 'A' } : l)),
    );
    const out = formTaxChecks(moved, review);
    expect(out.checks.map((w) => w.code)).toContain('tax_group_net_mismatch');
    const purina = moved.draft.split.items.lines[1] as ItemLineDraft;
    expect(out.causes).toEqual({ [purina.id]: 'Z' });
    const flags = scanFlags(moved, review, null, null);
    expect(flags.lines[purina.id]).toEqual([{ reason: 'tax', code: 'Z' }]);
    expect(flags.checks).toEqual(out.checks);
  });

  it('count the items, with a discount line set apart, and wait for amounts that read', () => {
    const { review, form } = reading();
    const fewer = withLines(form, (lines) => [
      ...lines.slice(0, 2),
      { ...(lines[2] as ItemLineDraft), price: '-0.50', taxCode: undefined },
    ]);
    const codes = formTaxChecks(fewer, review).checks.map((w) => w.code);
    expect(codes).toContain('item_count_mismatch');
    expect(formTaxChecks(fewer, review).causes).toEqual({});
    const unread = withLines(form, (lines) => [{ ...(lines[0] as ItemLineDraft), price: 'x' }]);
    expect(formTaxChecks(unread, review)).toEqual({ checks: [], causes: {} });
  });
});
