import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { ApiError } from '../src/api/client';
import { uploadAttachment } from '../src/api/attachments';
import { getDb } from '../src/db/schema';
import { ImageError, prepareImage } from '../src/features/attachments/image';
import { cancelUploadRetry } from '../src/features/attachments/queue';
import { en } from '../src/i18n/en';
import { fakePrepared, outboxTypes } from './attachments-support';
import { seedBalancesGroup, type Seeded } from './balances-seed';
import { outboxEvents } from './expenses-support';
import { resetAll } from './helpers';

vi.mock('../src/features/attachments/image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/attachments/image')>()),
  prepareImage: vi.fn(),
}));
vi.mock('../src/api/attachments', () => ({
  uploadAttachment: vi.fn(),
  downloadAttachment: vi.fn(),
}));

const a = en.attachments;
const g = en.balances.settle;
const prepare = vi.mocked(prepareImage);
const upload = vi.mocked(uploadAttachment);
let seeded: Seeded;
let urls = 0;

beforeEach(async () => {
  // Ana paid 120.00 for three. Ben (this device) owes Ana 40.00.
  seeded = await seedBalancesGroup({
    names: ['Ana', 'Ben', 'Chloe'],
    me: 'Ben',
    expenses: [
      { title: 'Groceries', payers: { Ana: 12000 }, shares: { Ana: 4000, Ben: 4000, Chloe: 4000 } },
    ],
  });
  prepare.mockReset();
  upload.mockReset();
  urls = 0;
  URL.createObjectURL = vi.fn(() => `blob:test/${++urls}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(async () => {
  cancelUploadRetry(seeded.groupId);
  await resetAll();
});

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

async function pick(label = 'one', container?: HTMLElement) {
  prepare.mockResolvedValueOnce(await fakePrepared(label));
  const input = container
    ? within(container).getByTestId('photo-file-input')
    : await screen.findByTestId('photo-file-input');
  fireEvent.change(input, {
    target: { files: [new File(['raw'], `${label}.jpg`, { type: 'image/jpeg' })] },
  });
}

/** Choose a payment (board SettleUpPick) from "1 of 1", then "Add a photo". */
async function openPhotos() {
  await userEvent.click(await screen.findByRole('button', { name: /^Choose a payment/ }));
  await userEvent.click(screen.getByRole('button', { name: new RegExp(`^${g.addPhoto}`) }));
}

/** Back to Settle up with the same payment. */
async function usePayment() {
  await userEvent.click(screen.getByRole('button', { name: g.usePayment }));
}

describe('photos in the settle up form', () => {
  it('drops a picked photo at once with the x on Settle up', async () => {
    renderAt('/group/settle?from=' + seeded.ids.Ben + '&to=' + seeded.ids.Ana);
    await screen.findByLabelText(g.amountLabel);
    await openPhotos();
    await pick();
    await screen.findByRole('button', { name: a.section.open(1, 1) });
    await usePayment();
    await userEvent.click(await screen.findByRole('button', { name: a.removeN(1) }));
    await waitFor(() => expect(screen.queryByText(a.added)).toBeNull());
    expect(await getDb().attachments.count()).toBe(0);
  });

  it('keeps a picked photo as a draft, then uploads it after the payment is saved', async () => {
    upload.mockResolvedValue(undefined);
    const router = renderAt('/group/settle?from=' + seeded.ids.Ben + '&to=' + seeded.ids.Ana);
    await screen.findByLabelText(g.amountLabel);
    // Photos are on Choose a payment, under "With the payment" (board SettleUpPick).
    await openPhotos();
    await pick();

    await screen.findByRole('button', { name: a.section.open(1, 1) });
    expect(screen.getByText(a.states.draftSettlement)).toBeInTheDocument();
    expect(screen.getByText(a.section.draftNoteSettlement)).toBeVisible();
    expect(await getDb().blobs.count()).toBe(1);
    expect(upload).not.toHaveBeenCalled();
    // Back on Settle up the photo stays with the payment, as a "Photo added" row (board
    // SettleUpPhoto).
    await usePayment();
    const rows = screen.getByRole('list', { name: a.section.title });
    expect(within(rows).getByText(a.added)).toBeVisible();
    expect(within(rows).getByRole('button', { name: a.removeN(1) })).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: en.common.markAsPaid }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/group'));

    await waitFor(async () =>
      expect(await outboxTypes()).toEqual(['settlement.created', 'attachment.added']),
    );
    expect(upload).toHaveBeenCalledTimes(1);
    const [created, added] = await outboxEvents();
    expect(added?.payload).toMatchObject({
      owner_type: 'settlement',
      owner_id: created?.entity_id,
    });
    expect((await getDb().attachments.toArray())[0]?.state).toBe('uploaded');
  });

  it('saves the payment when the photo cannot upload yet (offline)', async () => {
    upload.mockRejectedValue(new ApiError('network', 0, 'network'));
    renderAt('/group/settle?from=' + seeded.ids.Ben + '&to=' + seeded.ids.Ana);
    await screen.findByLabelText(g.amountLabel);
    await openPhotos();
    await pick();
    await screen.findByRole('button', { name: a.section.open(1, 1) });
    await usePayment();
    await userEvent.click(screen.getByRole('button', { name: en.common.markAsPaid }));

    await waitFor(async () => expect(await outboxTypes()).toEqual(['settlement.created']));
    await waitFor(async () =>
      expect((await getDb().attachments.toArray())[0]).toMatchObject({ state: 'queued' }),
    );
  });

  it('shows a clear message for a file that is not a photo and stores nothing', async () => {
    renderAt('/group/settle?from=' + seeded.ids.Ben + '&to=' + seeded.ids.Ana);
    prepare.mockRejectedValueOnce(new ImageError('not-image'));
    await openPhotos();
    fireEvent.change(await screen.findByTestId('photo-file-input'), {
      target: { files: [new File(['x'], 'scan.heic', { type: 'image/heic' })] },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(a.errors['not-image']);
    expect(await getDb().blobs.count()).toBe(0);
  });

  it('drops draft photos when the form is left without saving', async () => {
    const router = renderAt('/group/settle?from=' + seeded.ids.Ben + '&to=' + seeded.ids.Ana);
    await screen.findByLabelText(g.amountLabel);
    await openPhotos();
    await pick();
    await screen.findByRole('button', { name: a.section.open(1, 1) });
    await router.navigate('/group');
    await waitFor(async () => expect(await getDb().attachments.count()).toBe(0));
    expect(await outboxTypes()).toEqual([]);
  });
});

describe('photos on a payment in the history', () => {
  it('adds a photo to a saved payment and sends attachment.added for it', async () => {
    upload.mockResolvedValue(undefined);
    renderAt('/group/settle?from=' + seeded.ids.Ben + '&to=' + seeded.ids.Ana);
    await userEvent.click(await screen.findByRole('button', { name: en.common.markAsPaid }));
    // The payment is a compact row. Photos are on the payment itself.
    await userEvent.click(await screen.findByRole('link', { name: /^Open Ben paid Ana/ }));
    // The title sits in the header pill; the payment is in the main landmark.
    const detail = async () => {
      await screen.findByRole('heading', { name: en.common.payment });
      return screen.getByRole('main');
    };
    await pick('receipt', await detail());

    await waitFor(async () =>
      expect(await outboxTypes()).toEqual(['settlement.created', 'attachment.added']),
    );
    const [created, added] = await outboxEvents();
    expect(added?.payload).toMatchObject({
      owner_type: 'settlement',
      owner_id: created?.entity_id,
    });
    await waitFor(async () =>
      expect(
        within(await detail()).getByRole('button', { name: a.section.open(1, 1) }),
      ).toBeVisible(),
    );
    // Saved photos are not drafts, so no draft note shows.
    expect(within(await detail()).queryByText(a.section.draftNoteSettlement)).toBeNull();
  });
});
