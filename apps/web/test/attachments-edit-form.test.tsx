import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PDF_MIME } from '@balance/schema';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { getDb } from '../src/db/schema';
import { ImageError, prepareImage, sha256Hex } from '../src/features/attachments/image';
import { preparePdf } from '../src/features/attachments/pdf-file';
import { cancelUploadRetry } from '../src/features/attachments/queue';
import { en } from '../src/i18n/en';
import {
  fakePrepared,
  outboxTypes,
  storedExpenseWithPhoto,
  type World,
} from './attachments-support';
import { seedWithDan } from './expenses-support';
import { fileServer } from './file-server';
import { resetAll } from './helpers';

/*
 * Photos and PDFs on the Edit expense form: they are kept only when the edit is saved, and the
 * "+" pickers offer PDFs (bills) as well as photos.
 */

vi.mock('../src/features/attachments/image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/attachments/image')>()),
  prepareImage: vi.fn(),
}));
vi.mock('../src/features/attachments/pdf-file', async (importOriginal) => ({
  // pdf.js does not run in the test DOM: the PDF check is a stand-in.
  ...(await importOriginal<typeof import('../src/features/attachments/pdf-file')>()),
  preparePdf: vi.fn(),
}));
vi.mock('../src/features/attachments/pdf-view', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/attachments/pdf-view')>()),
  pdfPagePicture: vi.fn(async () => ({
    picture: new Blob(['page'], { type: 'image/png' }),
    width: 900,
    height: 1273,
    lines: [],
    pages: 1,
  })),
}));
vi.mock('../src/api/attachments', () => import('./file-server').then((m) => m.fileServer.api));

const a = en.attachments;
const e = en.expenses;
let g: World;

beforeEach(async () => {
  g = await seedWithDan();
  vi.mocked(prepareImage).mockReset();
  vi.mocked(preparePdf).mockReset();
  fileServer.reset();
  let urls = 0;
  URL.createObjectURL = vi.fn(() => `blob:test/${++urls}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(async () => {
  cancelUploadRetry(g.groupId);
  await resetAll();
});

/** A saved expense with one photo that the group already has, open on its Edit form. */
async function editExpenseWithPhoto() {
  const photo = await fakePrepared('old');
  const { expenseId, attachmentId } = await storedExpenseWithPhoto(g, photo);
  fileServer.holds(attachmentId, photo.blob);
  const router = createMemoryRouter(routes, { initialEntries: [`/expenses/${expenseId}/edit`] });
  render(<App router={router} />);
  await screen.findByRole('button', { name: a.section.open(1, 1) });
  return { expenseId, attachmentId, router };
}

async function pickPhoto(label: string) {
  vi.mocked(prepareImage).mockResolvedValueOnce(await fakePrepared(label));
  fireEvent.change(await screen.findByTestId('photo-file-input'), {
    target: { files: [new File(['raw'], `${label}.jpg`, { type: 'image/jpeg' })] },
  });
}

async function madeUpPdf() {
  const bytes = new TextEncoder().encode('%PDF-1.7 made-up bill %%EOF');
  return {
    blob: new Blob([bytes], { type: PDF_MIME }),
    mime: PDF_MIME,
    bytes: bytes.length,
    width: 595,
    height: 842,
    sha256: await sha256Hex(bytes),
  } as const;
}

function pickPdf() {
  fireEvent.change(screen.getByTestId('photo-file-input'), {
    target: { files: [new File(['%PDF-1.7'], 'bill.pdf', { type: PDF_MIME })] },
  });
}

describe('photos on the Edit expense form', () => {
  it('drops a photo added in the edit when the form is left without saving', async () => {
    const { expenseId, router } = await editExpenseWithPhoto();
    await pickPhoto('new');
    await screen.findByRole('button', { name: a.section.open(2, 2) });
    expect(screen.getByText(a.section.draftNote)).toBeVisible();

    await router.navigate(`/expenses/${expenseId}`);

    expect(await screen.findByRole('button', { name: a.section.open(1, 1) })).toBeVisible();
    await waitFor(async () => expect(await getDb().blobs.count()).toBe(1));
    expect(await outboxTypes()).not.toContain('attachment.added');
    expect(fileServer.uploads).toEqual([]);
  });

  it('keeps and uploads a photo added in the edit once the edit is saved', async () => {
    await editExpenseWithPhoto();
    await pickPhoto('new');
    await screen.findByRole('button', { name: a.section.open(2, 2) });

    await userEvent.click(screen.getByRole('button', { name: e.form.saveChanges }));

    await waitFor(async () => expect(await outboxTypes()).toContain('attachment.added'));
    expect(fileServer.uploads).toHaveLength(1);
    expect(await screen.findByRole('button', { name: a.section.open(2, 2) })).toBeVisible();
  });

  it('keeps a photo removed in the edit when the form is left without saving', async () => {
    const { expenseId, router } = await editExpenseWithPhoto();
    await userEvent.click(screen.getByRole('button', { name: a.section.open(1, 1) }));
    const sheet = await screen.findByRole('dialog', { name: a.section.title });
    await userEvent.click(within(sheet).getByRole('button', { name: a.viewer.remove }));
    await userEvent.click(screen.getByRole('button', { name: a.confirm.yes }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: a.section.open(1, 1) })).toBeNull(),
    );

    await router.navigate(`/expenses/${expenseId}`);

    expect(await screen.findByRole('button', { name: a.section.open(1, 1) })).toBeVisible();
    expect(await outboxTypes()).not.toContain('attachment.removed');
  });

  it('removes a photo removed in the edit once the edit is saved', async () => {
    await editExpenseWithPhoto();
    await userEvent.click(screen.getByRole('button', { name: a.section.open(1, 1) }));
    const sheet = await screen.findByRole('dialog', { name: a.section.title });
    await userEvent.click(within(sheet).getByRole('button', { name: a.viewer.remove }));
    await userEvent.click(screen.getByRole('button', { name: a.confirm.yes }));

    await userEvent.click(screen.getByRole('button', { name: e.form.saveChanges }));

    await waitFor(async () => expect(await outboxTypes()).toContain('attachment.removed'));
    await screen.findByText(a.section.title);
    expect(screen.queryByRole('button', { name: a.section.open(1, 1) })).toBeNull();
  });
});

describe('PDFs on an expense', () => {
  it('offers PDFs as well as photos in the "+" picker and in the Photos sheet', async () => {
    await editExpenseWithPhoto();
    expect(screen.getByTestId('photo-file-input')).toHaveAttribute(
      'accept',
      expect.stringContaining(PDF_MIME),
    );
    await userEvent.click(screen.getByRole('button', { name: a.section.open(1, 1) }));
    const sheet = await screen.findByRole('dialog', { name: a.section.title });
    expect(within(sheet).getByTestId('photo-sheet-add-input')).toHaveAttribute(
      'accept',
      expect.stringContaining(PDF_MIME),
    );
  });

  it('adds a picked PDF as a tile with its first page, under "Photos · Files", and saves it', async () => {
    await editExpenseWithPhoto();
    vi.mocked(preparePdf).mockResolvedValueOnce(await madeUpPdf());
    pickPdf();

    expect(await screen.findByRole('button', { name: a.section.openPdf(2, 2) })).toBeVisible();
    expect(screen.getByText(a.section.titleFiles)).toBeVisible();
    expect(prepareImage).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: e.form.saveChanges }));
    await waitFor(async () => expect(await outboxTypes()).toContain('attachment.added'));
    const added = (await getDb().attachments.toArray()).find((r) => r.state === 'uploaded');
    expect(added?.data).toMatchObject({ mime: PDF_MIME, width: 595, height: 842 });
  });

  it.each([
    ['pdf-too-large', a.errors['pdf-too-large']],
    ['pdf-active', a.errors['pdf-active']],
    ['pdf-locked', a.errors['pdf-locked']],
    ['pdf-damaged', a.errors['pdf-damaged']],
  ] as const)(
    'says why a refused PDF (%s) was not added, and stores nothing',
    async (code, text) => {
      await editExpenseWithPhoto();
      vi.mocked(preparePdf).mockRejectedValueOnce(new ImageError(code));
      pickPdf();

      expect(await screen.findByRole('alert')).toHaveTextContent(text);
      const mimes = (await getDb().attachments.toArray()).map(
        (r) => (r.data as { mime: string }).mime,
      );
      expect(mimes).not.toContain(PDF_MIME);
      expect(screen.getByText(a.section.title)).toBeVisible();
    },
  );
});
