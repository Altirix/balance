import { body, expensePayload, flatGroup, KIND, settlementPayload, uid } from './builders';

/** Preset payload: 40/60 percent split. */
export function presetPayload(a: string, b: string, name = 'Rent') {
  return {
    name,
    split: {
      method: 'percent',
      inputs: {
        participants: [
          { member_id: a, basis_points: 4000 },
          { member_id: b, basis_points: 6000 },
        ],
      },
    },
  };
}

/** Recurring bill payload with an equal split. */
export function recurringPayload(payer: string, other: string, amount = 5000) {
  return {
    title: 'Internet',
    amount,
    currency: 'EUR',
    payer_member_id: payer,
    preset_id: null,
    split: {
      method: 'equal',
      inputs: { participants: [{ member_id: payer }, { member_id: other }] },
    },
    category_id: uid(KIND.entity, 9999),
    frequency: 'monthly',
    anchor_date: '2026-01-15',
    day_of_month: 15,
    end_date: null,
    pro_rata: false,
  };
}

/** Attachment payload for an owner. */
export function attachmentPayload(ownerType: 'expense' | 'settlement', ownerId: string) {
  return {
    owner_type: ownerType,
    owner_id: ownerId,
    mime: 'image/webp',
    bytes: 1000,
    width: 800,
    height: 600,
    sha256: 'a'.repeat(64),
  };
}

/** A comment on an expense, by its writer. */
export function commentPayload(expenseId: string, writer: string, text = 'Was this the big shop?') {
  return {
    expense_id: expenseId,
    member_id: writer,
    written_at: '2026-01-11T09:30:00.000Z',
    text,
  };
}

/** IDs of the rich fixture entities. */
export const IDS = {
  expense: uid(KIND.entity, 101),
  settlement: uid(KIND.entity, 102),
  preset: uid(KIND.entity, 103),
  recurring: uid(KIND.entity, 104),
  category: uid(KIND.entity, 105),
  attachment: uid(KIND.entity, 106),
  batch: uid(KIND.batch, 1),
} as const;

/** Group with members, one entity of each type, all at version 1. */
export function richGroup() {
  const g = flatGroup();
  const { log, ana, ben } = g;
  log.add(
    IDS.expense,
    body(
      'expense.created',
      expensePayload(1000, ana, [
        [ana, 500],
        [ben, 500],
      ]),
    ),
  );
  log.add(IDS.settlement, body('settlement.created', settlementPayload(ben, ana, 200)));
  log.add(IDS.preset, body('preset.created', presetPayload(ana, ben)));
  log.add(IDS.recurring, body('recurring.created', recurringPayload(ana, ben)));
  log.add(IDS.category, body('category.created', { name: 'Pets', icon: 'paw' }));
  log.add(IDS.attachment, body('attachment.added', attachmentPayload('expense', IDS.expense)));
  return g;
}
