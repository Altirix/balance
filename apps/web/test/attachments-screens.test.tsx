import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { ApiError } from '../src/api/client';
import { getDb } from '../src/db/store';
import { MAX_ATTACHMENTS_PER_OWNER, PDF_MIME } from '@balance/schema';
import { ImageError, prepareImage, sha256Hex } from '../src/features/attachments/image';
import { addPhoto } from '../src/features/attachments/photos';
import { cancelUploadRetry } from '../src/features/attachments/queue';
import { en } from '../src/i18n/en';
import { TOUCH_HOLD_MS } from '../src/components/Magnifier';
import {
  fakePrepared,
  outboxTypes,
  pendingExpense,
  storedExpenseWithPhoto,
  type World,
} from './attachments-support';
import { outboxEvents, seedWithDan } from './expenses-support';
import { fileServer } from './file-server';
import { addEveryoneToSplit, resetAll } from './helpers';

vi.mock('../src/features/attachments/image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/attachments/image')>()),
  prepareImage: vi.fn(),
}));
vi.mock('../src/features/attachments/pdf-view', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/attachments/pdf-view')>()),
  // pdf.js does not run in the test DOM: a drawn page is a stand-in picture.
  pdfPagePicture: vi.fn(async (_id: string, _file: Blob, index: number) => ({
    picture: new Blob([`page ${index + 1}`], { type: 'image/png' }),
    width: 900,
    height: 1273,
    lines: [],
    pages: 3,
  })),
}));
vi.mock('../src/api/attachments', () => import('./file-server').then((m) => m.fileServer.api));

const a = en.attachments;
const e = en.expenses;
const prepare = vi.mocked(prepareImage);
let g: World;
let urls = 0;

beforeEach(async () => {
  g = await seedWithDan();
  prepare.mockReset();
  fileServer.reset();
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

/** Opens photo n of total in the Photos sheet and presses Remove there. */
async function removeFromSheet(n: number, total: number) {
  await userEvent.click(await screen.findByRole('button', { name: a.section.open(n, total) }));
  const sheet = await screen.findByRole('dialog', { name: a.section.title });
  await userEvent.click(within(sheet).getByRole('button', { name: a.viewer.remove }));
  return sheet;
}

describe('photos in the add expense form', () => {
  it('stores a picked photo at once, shows a blob thumbnail, and uploads after the expense is saved', async () => {
    renderAt('/group/add');
    await addEveryoneToSplit();
    await pick();

    const thumb = await screen.findByRole('button', { name: a.section.open(1, 1) });
    await waitFor(() => expect(thumb.querySelector('img')).not.toBeNull());
    const img = thumb.querySelector('img');
    expect(img?.getAttribute('src')).toMatch(/^blob:/);
    expect(img).not.toHaveAttribute('style');
    expect(screen.getByText(a.states.draft)).toBeInTheDocument();
    // Stored on the device already, and not uploaded before the expense is saved.
    expect(await getDb().blobs.count()).toBe(1);
    expect(fileServer.uploads).toEqual([]);

    await userEvent.type(screen.getByLabelText(en.common.amount), '12.50');
    await userEvent.type(screen.getByLabelText(en.common.description), 'Lunch');
    await userEvent.click(screen.getByRole('button', { name: e.form.save }));

    await waitFor(async () =>
      expect(await outboxTypes()).toEqual(['expense.created', 'attachment.added']),
    );
    const [created, added] = await outboxEvents();
    expect(added?.payload).toMatchObject({ owner_type: 'expense', owner_id: created?.entity_id });
    const row = (await getDb().attachments.toArray())[0];
    expect(row?.state).toBe('uploaded');
    expect(fileServer.uploads).toEqual([row?.id]);
  });

  it('saves the expense when the photo cannot upload yet (offline)', async () => {
    fileServer.outOfReach();
    renderAt('/group/add');
    await addEveryoneToSplit();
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
    await removeFromSheet(1, 1);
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
    for (let i = 0; i < MAX_ATTACHMENTS_PER_OWNER; i++) {
      await pick(`p${i}`);
      await screen.findByRole('button', { name: a.section.open(i + 1, i + 1) });
    }
    expect(screen.getByRole('button', { name: a.section.add })).toBeDisabled();
    expect(screen.getByText(a.section.limit(MAX_ATTACHMENTS_PER_OWNER))).toBeInTheDocument();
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
    renderAt(`/expenses/${expenseId}`);

    // No photo yet: the row holds the tile alone, and there is no "Add photo" button elsewhere.
    const section = (await screen.findByRole('heading', { name: a.section.title })).closest(
      'section',
    ) as HTMLElement;
    const tile = within(section).getByRole('button', { name: a.section.add });
    expect(within(section).getAllByRole('button', { name: a.section.add })).toHaveLength(1);
    // The tile opens the file picker (the hidden input behind it).
    let picker = false;
    screen.getByTestId('photo-file-input').addEventListener('click', (event) => {
      picker = true;
      event.preventDefault();
    });
    await userEvent.click(tile);
    expect(picker).toBe(true);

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
    // No × on the thumbnails: Remove sits in the Photos sheet and asks first.
    expect(within(section).queryByRole('button', { name: a.removeN(1) })).toBeNull();
    const sheet = await removeFromSheet(2, 2);
    const dialog = within(sheet).getByRole('alertdialog', { name: a.confirm.title });
    await userEvent.click(within(dialog).getByRole('button', { name: a.confirm.no }));
    expect(within(sheet).getByRole('button', { name: a.viewer.retake(2) })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: a.section.open(2, 2) })).toBeVisible();

    // Edit is the header pencil; Delete sits in the foot after the photos (board ExpenseDetail).
    const actions = screen.getByRole('group', { name: e.detail.actions });
    expect(screen.getByRole('link', { name: en.common.editExpense })).toBeVisible();
    expect(within(actions).getByRole('button', { name: e.detail.delete })).toBeVisible();
    expect(
      section.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('shows a placeholder, fetches the photo of another device with headers, and opens it in a dialog', async () => {
    const photo = await fakePrepared('remote');
    const { expenseId, attachmentId } = await storedExpenseWithPhoto(g, photo);
    fileServer.holds(attachmentId, photo.blob);
    renderAt(`/expenses/${expenseId}`);

    const thumb = await screen.findByRole('button', { name: a.section.open(1, 1) });
    await waitFor(() => expect(thumb.querySelector('img')).not.toBeNull());
    // Fetched once, and kept on this device for the group.
    expect(fileServer.downloads).toEqual([attachmentId]);
    expect((await getDb().blobs.get(attachmentId))?.group_id).toBe(g.groupId);

    await userEvent.click(thumb);
    const dialog = await screen.findByRole('dialog', { name: a.section.title });
    // The sheet reads the stored photo itself, so the picture comes a moment after the dialog.
    const picture = await within(dialog).findByRole('group', { name: a.viewer.alt });
    expect(picture.querySelector('image')?.getAttribute('href')).toMatch(/^blob:/);
    // The × is for screen readers only (the sheet closes by its backdrop or a swipe).
    expect(within(dialog).getByRole('button', { name: en.common.done })).toHaveFocus();
    // A tap on the photo opens it full screen over the sheet; Escape goes back to the sheet.
    await userEvent.click(picture);
    const zoom = await screen.findByRole('dialog', { name: a.viewer.title });
    expect(await within(zoom).findByRole('group', { name: a.viewer.alt })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(zoom).not.toBeInTheDocument());
    expect(within(dialog).getByRole('button', { name: a.viewer.enlarge })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(thumb).toHaveFocus();
  });

  it('shows a bill PDF by its pages, with a PDF tag, and offers it as a download', async () => {
    // A made-up file: only its type and hash matter here, pdf.js is not run.
    const bytes = new TextEncoder().encode('%PDF-1.4 made-up bill %%EOF');
    const pdf = {
      blob: new Blob([bytes], { type: PDF_MIME }),
      mime: PDF_MIME,
      bytes: bytes.length,
      width: 595,
      height: 842,
      sha256: await sha256Hex(bytes),
    };
    const { expenseId, attachmentId } = await storedExpenseWithPhoto(
      g,
      pdf as never,
      'Electricity',
    );
    fileServer.holds(attachmentId, pdf.blob);
    renderAt(`/expenses/${expenseId}`);

    expect(await screen.findByText(a.section.titleFiles)).toBeVisible();
    const tile = await screen.findByRole('button', { name: a.section.openPdf(1, 1) });
    await waitFor(() => expect(tile.querySelector('img')).not.toBeNull());
    expect(screen.getByText(a.pdf.kind)).toBeInTheDocument();

    await userEvent.click(tile);
    const sheet = await screen.findByRole('dialog', { name: a.section.title });
    expect(await within(sheet).findByRole('group', { name: a.pdf.alt(1, 3) })).toBeVisible();
    // The pager learns the page count one render after the page shows: wait for it.
    expect(await within(sheet).findByText(a.pdf.page(1, 3))).toBeVisible();
    // The pager turns the pages of the PDF, and stops at its last page when nothing follows.
    await userEvent.keyboard('{ArrowRight}');
    expect(await within(sheet).findByRole('group', { name: a.pdf.alt(2, 3) })).toBeVisible();
    await userEvent.click(within(sheet).getByRole('button', { name: en.common.next }));
    expect(await within(sheet).findByText(a.pdf.page(3, 3))).toBeVisible();
    expect(within(sheet).getByRole('button', { name: en.common.next })).toBeDisabled();

    // A PDF cannot be retaken: Download PDF hands the stored file to the browser.
    expect(within(sheet).queryByRole('button', { name: a.viewer.retake(1) })).toBeNull();
    const saved: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function save(
      this: HTMLAnchorElement,
    ) {
      saved.push(this.download);
    });
    await userEvent.click(within(sheet).getByRole('button', { name: a.pdf.download }));
    await waitFor(() => expect(saved).toEqual(['electricity.pdf']));
    vi.mocked(HTMLAnchorElement.prototype.click).mockRestore();

    await userEvent.click(within(sheet).getByRole('button', { name: a.viewer.remove }));
    expect(screen.getByRole('alertdialog', { name: a.pdf.confirmTitle })).toBeVisible();
  });

  it('enlarges a PDF page full screen to zoom and turn pages, and goes back to the same page', async () => {
    const bytes = new TextEncoder().encode('%PDF-1.4 made-up bill %%EOF');
    const pdf = {
      blob: new Blob([bytes], { type: PDF_MIME }),
      mime: PDF_MIME,
      bytes: bytes.length,
      width: 595,
      height: 842,
      sha256: await sha256Hex(bytes),
    };
    const { expenseId, attachmentId } = await storedExpenseWithPhoto(g, pdf as never, 'Bill');
    fileServer.holds(attachmentId, pdf.blob);
    renderAt(`/expenses/${expenseId}`);
    await userEvent.click(await screen.findByRole('button', { name: a.section.openPdf(1, 1) }));
    const sheet = await screen.findByRole('dialog', { name: a.section.title });
    // The pager learns the page count one render after the page shows: wait for it.
    expect(await within(sheet).findByText(a.pdf.page(1, 3))).toBeVisible();
    await userEvent.click(within(sheet).getByRole('button', { name: en.common.next }));
    expect(await within(sheet).findByText(a.pdf.page(2, 3))).toBeVisible();

    await userEvent.click(within(sheet).getByRole('button', { name: a.viewer.enlarge }));
    const zoom = await screen.findByRole('dialog', { name: a.pdf.kind });
    const page = await within(zoom).findByRole('group', { name: a.pdf.alt(2, 3) });
    expect(within(zoom).getByText(a.pdf.page(2, 3))).toBeVisible();
    const fitted = page.getAttribute('viewBox');
    await userEvent.click(within(zoom).getByRole('button', { name: en.pictures.viewer.zoomIn }));
    expect(page.getAttribute('viewBox')).not.toBe(fitted);

    await userEvent.click(within(zoom).getByRole('button', { name: en.common.next }));
    expect(await within(zoom).findByRole('group', { name: a.pdf.alt(3, 3) })).toBeVisible();
    expect(within(zoom).getByRole('button', { name: en.common.next })).toBeDisabled();

    await userEvent.click(within(zoom).getByRole('button', { name: en.common.close }));
    await waitFor(() => expect(zoom).not.toBeInTheDocument());
    expect(within(sheet).getByText(a.pdf.page(3, 3))).toBeVisible();
  });

  it('does not turn the page or enlarge it when a finger is held on it for the magnifier', async () => {
    const bytes = new TextEncoder().encode('%PDF-1.4 made-up bill %%EOF');
    const pdf = {
      blob: new Blob([bytes], { type: PDF_MIME }),
      mime: PDF_MIME,
      bytes: bytes.length,
      width: 595,
      height: 842,
      sha256: await sha256Hex(bytes),
    };
    const { expenseId, attachmentId } = await storedExpenseWithPhoto(g, pdf as never, 'Bill');
    fileServer.holds(attachmentId, pdf.blob);
    renderAt(`/expenses/${expenseId}`);
    await userEvent.click(await screen.findByRole('button', { name: a.section.openPdf(1, 1) }));
    const sheet = await screen.findByRole('dialog', { name: a.section.title });
    // The counter shows before the page is drawn: wait for the picture itself.
    const page = await within(sheet).findByRole('group', { name: a.pdf.alt(1, 3) });

    // jsdom has no PointerEvent: one with the finger's type and place.
    class FingerEvent extends MouseEvent {
      readonly pointerType = 'touch';
    }
    vi.stubGlobal('PointerEvent', FingerEvent);
    // A quick swipe turns the page.
    fireEvent.pointerDown(page, { clientX: 220, clientY: 100 });
    fireEvent.pointerUp(page, { clientX: 100, clientY: 100 });
    expect(await within(sheet).findByText(a.pdf.page(2, 3))).toBeVisible();
    await userEvent.click(within(sheet).getByRole('button', { name: a.viewer.previous }));
    expect(await within(sheet).findByText(a.pdf.page(1, 3))).toBeVisible();

    // Held past the wait, then moved sideways as far as a swipe, then let go: the lens only.
    // The page is drawn again after turning back, so wait for its picture, not only its label.
    const held = await within(sheet).findByRole('group', { name: a.pdf.alt(1, 3) });
    fireEvent.pointerDown(held, { clientX: 220, clientY: 100 });
    await act(() => new Promise((done) => setTimeout(done, TOUCH_HOLD_MS + 50)));
    fireEvent.pointerMove(held, { clientX: 100, clientY: 100 });
    fireEvent.pointerUp(held, { clientX: 100, clientY: 100 });
    fireEvent.click(held);
    vi.unstubAllGlobals();

    expect(within(sheet).getByText(a.pdf.page(1, 3))).toBeVisible();
    expect(screen.queryByRole('dialog', { name: a.pdf.kind })).toBeNull();
  });

  it('says "This photo is not available." for a 404', async () => {
    const photo = await fakePrepared('gone');
    // The server no longer has the file.
    const { expenseId } = await storedExpenseWithPhoto(g, photo);
    renderAt(`/expenses/${expenseId}`);
    const thumb = await screen.findByRole('button', { name: a.section.open(1, 1) });
    await userEvent.click(thumb);
    expect(await screen.findByText(a.viewer.unavailable)).toBeInTheDocument();
  });

  it('shows a failed upload with its reason and lets the member try again', async () => {
    const expenseId = await pendingExpense(g);
    prepare.mockResolvedValueOnce(await fakePrepared('big'));
    fileServer.refusesNextUpload(new ApiError('http', 422, 'attachment_invalid'));
    // The expense is only in the outbox; the detail screen reads it from the projection.
    renderAt(`/expenses/${expenseId}`);
    fireEvent.change(await screen.findByTestId('photo-file-input'), {
      target: { files: [new File(['raw'], 'a.jpg', { type: 'image/jpeg' })] },
    });
    expect(await screen.findByText(a.failure.invalid)).toBeInTheDocument();
    expect(screen.getByText(a.states.failed)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: en.common.tryAgain }));
    await waitFor(async () => expect(await outboxTypes()).toContain('attachment.added'));
    // Sent: the dot goes, as for a photo from another device.
    await waitFor(() => expect(screen.queryByText(a.states.failed)).toBeNull());
    expect(screen.queryByText(a.states.uploaded)).toBeNull();
  });

  it('keeps a photo the full group refused waiting, says the host can make room, and offers no Try again', async () => {
    const expenseId = await pendingExpense(g);
    prepare.mockResolvedValueOnce(await fakePrepared('big'));
    fileServer.refusesNextUpload(new ApiError('http', 413, 'quota_exceeded'));
    renderAt(`/expenses/${expenseId}`);
    fireEvent.change(await screen.findByTestId('photo-file-input'), {
      target: { files: [new File(['raw'], 'a.jpg', { type: 'image/jpeg' })] },
    });
    expect(await screen.findByText(a.notice.groupFull)).toBeInTheDocument();
    expect(screen.getByText(a.states.queued)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.common.tryAgain })).toBeNull();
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
      expect(fileServer.uploads).toEqual([]);
      expect((await getDb().attachments.get(photo.id))?.state).toBe('queued');
      expect(await getDb().blobs.get(photo.id)).toBeDefined();
    } finally {
      onLine.mockRestore();
    }
  });

  it('removes a sent photo with attachment.removed after a confirmation that mentions the activity log', async () => {
    const expenseId = await pendingExpense(g);
    prepare.mockResolvedValueOnce(await fakePrepared('sent'));
    renderAt(`/expenses/${expenseId}`);
    fireEvent.change(await screen.findByTestId('photo-file-input'), {
      target: { files: [new File(['raw'], 'a.jpg', { type: 'image/jpeg' })] },
    });
    await waitFor(async () => expect(await outboxTypes()).toContain('attachment.added'));
    await removeFromSheet(1, 1);
    expect(screen.getByRole('alertdialog')).toHaveTextContent(a.confirm.body);
    await userEvent.click(screen.getByRole('button', { name: a.confirm.yes }));
    await waitFor(async () => expect(await outboxTypes()).toContain('attachment.removed'));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: a.section.open(1, 1) })).toBeNull(),
    );
    // The last photo went, so the sheet closed.
    expect(screen.queryByRole('dialog', { name: a.section.title })).toBeNull();
  });

  it('turns the pages of the Photos sheet and retakes a photo in its place', async () => {
    const expenseId = await pendingExpense(g);
    renderAt(`/expenses/${expenseId}`);
    for (const label of ['one', 'two']) {
      prepare.mockResolvedValueOnce(await fakePrepared(label));
      fireEvent.change(await screen.findByTestId('photo-file-input'), {
        target: { files: [new File(['raw'], `${label}.jpg`, { type: 'image/jpeg' })] },
      });
      await screen.findByRole('button', {
        name: a.section.open(label === 'one' ? 1 : 2, label === 'one' ? 1 : 2),
      });
    }
    await userEvent.click(screen.getByRole('button', { name: a.section.open(1, 2) }));
    const sheet = await screen.findByRole('dialog', { name: a.section.title });
    expect(within(sheet).getByText(a.viewer.counter(1, 2))).toBeVisible();
    expect(within(sheet).getByRole('button', { name: a.viewer.previous })).toBeDisabled();
    await waitFor(() =>
      expect(within(sheet).getByRole('button', { name: en.common.done })).toHaveFocus(),
    );
    await userEvent.keyboard('{ArrowRight}');
    expect(within(sheet).getByText(a.viewer.counter(2, 2))).toBeVisible();
    await userEvent.click(within(sheet).getByRole('button', { name: a.viewer.previous }));
    expect(within(sheet).getByText(a.viewer.counter(1, 2))).toBeVisible();

    // Retake photo 1: the new photo is added and the old one removed.
    const before = (await getDb().attachments.toArray()).map((r) => r.id);
    prepare.mockResolvedValueOnce(await fakePrepared('three'));
    fireEvent.change(within(sheet).getByTestId('photo-retake-input'), {
      target: { files: [new File(['raw'], 'three.jpg', { type: 'image/jpeg' })] },
    });
    await waitFor(async () => {
      const ids = (await getDb().attachments.toArray()).map((r) => r.id);
      expect(ids).toHaveLength(2);
      expect(ids).not.toContain(before[0]);
    });
  });
});
