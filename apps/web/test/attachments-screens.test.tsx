import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { ApiError } from '../src/api/client';
import { downloadAttachment, uploadAttachment } from '../src/api/attachments';
import { getDb } from '../src/db/schema';
import { MAX_PHOTOS_PER_OWNER } from '../src/features/attachments/constants';
import { ImageError, prepareImage } from '../src/features/attachments/image';
import { addPhoto } from '../src/features/attachments/local';
import { cancelUploadRetry } from '../src/features/attachments/queue';
import { en } from '../src/i18n/en';
import {
  fakePrepared,
  outboxTypes,
  pendingExpense,
  storedExpenseWithPhoto,
  type World,
} from './attachments-support';
import { outboxEvents, seedWithDan } from './expenses-support';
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
const e = en.expenses;
const prepare = vi.mocked(prepareImage);
const upload = vi.mocked(uploadAttachment);
const download = vi.mocked(downloadAttachment);
let g: World;
let urls = 0;

beforeEach(async () => {
  g = await seedWithDan();
  prepare.mockReset();
  upload.mockReset();
  download.mockReset();
  urls = 0;
  URL.createObjectURL = vi.fn(() => `blob:test/${++urls}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(async () => {
  cancelUploadRetry(g.groupId);
  await resetAll();
});

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

async function pick(label = 'one') {
  prepare.mockResolvedValueOnce(await fakePrepared(label));
  const input = await screen.findByTestId('photo-file-input');
  fireEvent.change(input, {
    target: { files: [new File(['raw'], `${label}.jpg`, { type: 'image/jpeg' })] },
  });
}

describe('photos in the add expense form', () => {
  it('stores a picked photo at once, shows a blob thumbnail, and uploads after the expense is saved', async () => {
    upload.mockResolvedValue(undefined);
    renderAt('/group/add');
    await pick();

    const thumb = await screen.findByRole('button', { name: a.section.open(1, 1) });
    await waitFor(() => expect(thumb.querySelector('img')).not.toBeNull());
    const img = thumb.querySelector('img');
    expect(img?.getAttribute('src')).toMatch(/^blob:/);
    expect(img).not.toHaveAttribute('style');
    expect(screen.getByText(a.states.draft)).toBeInTheDocument();
    // Stored on the device already, and not uploaded before the expense is saved.
    expect(await getDb().blobs.count()).toBe(1);
    expect(upload).not.toHaveBeenCalled();

    await userEvent.type(screen.getByLabelText(en.common.amount), '12.50');
    await userEvent.type(screen.getByLabelText(en.common.description), 'Lunch');
    await userEvent.click(screen.getByRole('button', { name: e.form.save }));

    await waitFor(async () =>
      expect(await outboxTypes()).toEqual(['expense.created', 'attachment.added']),
    );
    expect(upload).toHaveBeenCalledTimes(1);
    const [created, added] = await outboxEvents();
    expect(added?.payload).toMatchObject({ owner_type: 'expense', owner_id: created?.entity_id });
    const row = (await getDb().attachments.toArray())[0];
    expect(row?.state).toBe('uploaded');
  });

  it('saves the expense when the photo cannot upload yet (offline)', async () => {
    upload.mockRejectedValue(new ApiError('network', 0, 'network'));
    renderAt('/group/add');
    await pick();
    await screen.findByRole('button', { name: a.section.open(1, 1) });
    await userEvent.type(screen.getByLabelText(en.common.amount), '9');
    await userEvent.type(screen.getByLabelText(en.common.description), 'Taxi');
    await userEvent.click(screen.getByRole('button', { name: e.form.save }));

    await waitFor(async () => expect(await outboxTypes()).toEqual(['expense.created']));
    await waitFor(async () =>
      expect((await getDb().attachments.toArray())[0]).toMatchObject({ state: 'queued' }),
    );
  });

  it('shows the clear message for a file that is not a usable photo, and stores nothing', async () => {
    renderAt('/group/add');
    prepare.mockRejectedValueOnce(new ImageError('not-image'));
    fireEvent.change(await screen.findByTestId('photo-file-input'), {
      target: { files: [new File(['x'], 'scan.heic', { type: 'image/heic' })] },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(a.errors['not-image']);
    expect(await getDb().blobs.count()).toBe(0);
  });

  it('removes a draft photo after a confirmation, and sends nothing', async () => {
    renderAt('/group/add');
    await pick();
    await screen.findByRole('button', { name: a.section.open(1, 1) });
    await userEvent.click(screen.getByRole('button', { name: a.removeN(1) }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('activity log');
    await userEvent.click(within(dialog).getByRole('button', { name: a.confirm.yes }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: a.section.open(1, 1) })).toBeNull(),
    );
    expect(await getDb().blobs.count()).toBe(0);
    expect(await outboxTypes()).toEqual([]);
  });

  it('stops at the limit for each expense', async () => {
    renderAt('/group/add');
    for (let i = 0; i < MAX_PHOTOS_PER_OWNER; i++) {
      await pick(`p${i}`);
      await screen.findByRole('button', { name: a.section.open(i + 1, i + 1) });
    }
    expect(screen.getByRole('button', { name: a.section.add })).toBeDisabled();
    expect(screen.getByText(a.section.limit(MAX_PHOTOS_PER_OWNER))).toBeInTheDocument();
  });

  it('drops draft photos when the form is left without saving', async () => {
    const router = renderAt('/group/add');
    await pick();
    await screen.findByRole('button', { name: a.section.open(1, 1) });
    await act(async () => {
      await router.navigate('/expenses');
    });
    await waitFor(async () => expect(await getDb().attachments.count()).toBe(0));
    expect(await getDb().blobs.count()).toBe(0);
  });
});

describe('photos on the expense detail', () => {
  it('adds a photo with a greyed "+" tile, last in the thumbnail row, and the actions on the expense come after', async () => {
    const expenseId = await pendingExpense(g);
    upload.mockResolvedValue(undefined);
    renderAt(`/expenses/${expenseId}`);

    // No photo yet: the row holds the tile alone, and there is no "Add photo" button elsewhere.
    const section = (await screen.findByRole('heading', { name: a.section.title })).closest(
      'section',
    ) as HTMLElement;
    const tile = within(section).getByRole('button', { name: a.section.add });
    expect(tile).toHaveClass('photos__thumb', 'photos__add');
    expect(tile).toHaveTextContent('+');
    expect(within(section).getAllByRole('button', { name: a.section.add })).toHaveLength(1);
    const click = vi.spyOn(screen.getByTestId('photo-file-input'), 'click');
    await userEvent.click(tile);
    expect(click).toHaveBeenCalledTimes(1);

    for (const label of ['one', 'two']) {
      prepare.mockResolvedValueOnce(await fakePrepared(label));
      fireEvent.change(screen.getByTestId('photo-file-input'), {
        target: { files: [new File(['raw'], `${label}.jpg`, { type: 'image/jpeg' })] },
      });
    }
    await screen.findByRole('button', { name: a.section.open(2, 2) });
    const items = within(section).getAllByRole('listitem');
    // Two thumbnails, then the tile last.
    expect(within(items[2] as HTMLElement).getByRole('button', { name: a.section.add })).toBe(
      within(section).getByRole('button', { name: a.section.add }),
    );
    expect(screen.getByRole('button', { name: a.removeN(1) })).toBeVisible();
    expect(screen.getByRole('button', { name: a.removeN(2) })).toBeVisible();

    // The x of photo 2 asks first.
    await userEvent.click(screen.getByRole('button', { name: a.removeN(2) }));
    const dialog = screen.getByRole('alertdialog', { name: a.confirm.title });
    await userEvent.click(within(dialog).getByRole('button', { name: a.confirm.no }));
    expect(screen.getByRole('button', { name: a.section.open(2, 2) })).toBeVisible();

    // Edit is the header pencil; Delete sits in the foot after the photos (board ExpenseDetail).
    const actions = screen.getByRole('group', { name: e.detail.actions });
    expect(screen.getByRole('link', { name: en.common.editExpense })).toBeVisible();
    expect(within(actions).getByRole('button', { name: e.detail.delete })).toBeVisible();
    expect(
      section.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(en.common.editExpense).toBe('Edit expense');
    expect(e.detail.delete).toBe('Delete expense');
  });

  it('shows a placeholder, fetches the photo of another device with headers, and opens it in a dialog', async () => {
    const photo = await fakePrepared('remote');
    const { expenseId, attachmentId } = await storedExpenseWithPhoto(g, photo);
    download.mockResolvedValue(photo.blob);
    renderAt(`/expenses/${expenseId}`);

    const thumb = await screen.findByRole('button', { name: a.section.open(1, 1) });
    await waitFor(() => expect(thumb.querySelector('img')).not.toBeNull());
    expect(download).toHaveBeenCalledTimes(1);
    expect(download.mock.calls[0]?.[1]).toBe(attachmentId);
    expect((await getDb().blobs.get(attachmentId))?.group_id).toBe(g.groupId);

    await userEvent.click(thumb);
    const dialog = await screen.findByRole('dialog', { name: a.viewer.title });
    // The viewer reads the stored photo itself, so the picture comes a moment after the dialog.
    expect((await within(dialog).findByRole('img')).getAttribute('src')).toMatch(/^blob:/);
    expect(within(dialog).getByRole('button', { name: en.common.close })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(thumb).toHaveFocus();
  });

  it('says "This photo is not available." for a 404', async () => {
    const photo = await fakePrepared('gone');
    const { expenseId } = await storedExpenseWithPhoto(g, photo);
    download.mockRejectedValue(new ApiError('http', 404, 'not_found'));
    renderAt(`/expenses/${expenseId}`);
    const thumb = await screen.findByRole('button', { name: a.section.open(1, 1) });
    await userEvent.click(thumb);
    expect(await screen.findByText(a.viewer.unavailable)).toBeInTheDocument();
  });

  it('shows a failed upload with its reason and lets the member try again', async () => {
    const expenseId = await pendingExpense(g);
    prepare.mockResolvedValueOnce(await fakePrepared('big'));
    upload.mockRejectedValueOnce(new ApiError('http', 413, 'quota_exceeded'));
    // The expense is only in the outbox; the detail screen reads it from the projection.
    renderAt(`/expenses/${expenseId}`);
    fireEvent.change(await screen.findByTestId('photo-file-input'), {
      target: { files: [new File(['raw'], 'a.jpg', { type: 'image/jpeg' })] },
    });
    expect(await screen.findByText(a.failure.quota)).toBeInTheDocument();
    expect(screen.getByText(a.states.failed)).toBeInTheDocument();

    upload.mockResolvedValue(undefined);
    await userEvent.click(screen.getByRole('button', { name: en.common.tryAgain }));
    await waitFor(async () => expect(await outboxTypes()).toContain('attachment.added'));
    expect(await screen.findByText(a.states.uploaded)).toBeInTheDocument();
  });

  it('shows a photo that a reload left uploading as waiting, offline, and tries no upload', async () => {
    const expenseId = await pendingExpense(g);
    const photo = await addPhoto(
      { groupId: g.groupId, memberId: g.ana, ownerType: 'expense', ownerId: expenseId },
      new Blob(['x']),
      { draft: false, prepare: async () => fakePrepared() },
    );
    await getDb().attachments.update(photo.id, { state: 'uploading' });
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      renderAt(`/expenses/${expenseId}`);
      expect(await screen.findByText(a.states.queued)).toBeInTheDocument();
      expect(screen.queryByText(a.states.uploading)).not.toBeInTheDocument();
      expect(upload).not.toHaveBeenCalled();
      expect((await getDb().attachments.get(photo.id))?.state).toBe('queued');
      expect(await getDb().blobs.get(photo.id)).toBeDefined();
    } finally {
      onLine.mockRestore();
    }
  });

  it('removes a sent photo with attachment.removed after a confirmation that mentions the activity log', async () => {
    const expenseId = await pendingExpense(g);
    prepare.mockResolvedValueOnce(await fakePrepared('sent'));
    upload.mockResolvedValue(undefined);
    renderAt(`/expenses/${expenseId}`);
    fireEvent.change(await screen.findByTestId('photo-file-input'), {
      target: { files: [new File(['raw'], 'a.jpg', { type: 'image/jpeg' })] },
    });
    await screen.findByText(a.states.uploaded);
    await userEvent.click(screen.getByRole('button', { name: a.removeN(1) }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent(a.confirm.body);
    await userEvent.click(screen.getByRole('button', { name: a.confirm.yes }));
    await waitFor(async () => expect(await outboxTypes()).toContain('attachment.removed'));
    await waitFor(() => expect(screen.queryByText(a.states.uploaded)).toBeNull());
  });
});
