import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetScanStatus } from '../src/features/scan/status';
import { en } from '../src/i18n/en';
import { resetAll } from './helpers';
import { deviceOcr, installBrowserPictures, scanServer } from './scan-edges';
import { renderAt } from './render-at';
import { world } from './world';

/* The start of a scan on a computer (board DesktopScanPanel): files dropped or pasted are read. */

vi.mock('../src/api/scan', () => import('./scan-edges').then((m) => m.scanApi));
vi.mock('../src/features/scan/ocr/paddle-engine', () =>
  import('./scan-edges').then((m) => m.paddleModule),
);
vi.mock('../src/features/attachments/image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/attachments/image')>()),
  prepareImage: (await import('./scan-edges')).fakePrepare,
}));

const cap = en.scan.capture;

function screenWidth(wide: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: wide && query.includes('min-width'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

beforeEach(async () => {
  await world().save();
  resetScanStatus();
  window.sessionStorage.clear();
  scanServer.reset({ enabled: false });
  deviceOcr.reset();
  installBrowserPictures();
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await resetAll();
});

const photo = () => new File(['x'], 'receipt.png', { type: 'image/png' });
const drop = (files: File[]) =>
  fireEvent.drop(document.body, { dataTransfer: { types: ['Files'], files } });
const paste = (files: File[]) => fireEvent.paste(document.body, { clipboardData: { files } });

describe('the start of a scan on a computer', () => {
  it('has one drop area in place of Take a photo and Photo or PDF', async () => {
    screenWidth(true);
    renderAt('/group/scan');
    expect(await screen.findByText(cap.dropTitle)).toBeVisible();
    expect(screen.getByRole('button', { name: cap.dropChoose })).toBeVisible();
    expect(screen.queryByRole('button', { name: cap.take })).toBeNull();
    expect(screen.queryByRole('button', { name: en.scan.pdf.choose })).toBeNull();
  });

  it.each([
    ['dropped', drop],
    ['pasted', paste],
  ])('reads a %s photo', async (_, give) => {
    screenWidth(true);
    renderAt('/group/scan');
    await screen.findByText(cap.dropTitle);
    give([photo()]);
    await waitFor(() => expect(screen.queryByText(cap.dropTitle)).toBeNull());
  });

  it('leaves pasted files that are no receipt alone', async () => {
    screenWidth(true);
    renderAt('/group/scan');
    await screen.findByText(cap.dropTitle);
    paste([new File(['a,b'], 'list.csv', { type: 'text/csv' })]);
    expect(screen.getByText(cap.dropTitle)).toBeVisible();
  });
});

it('a phone keeps Take a photo and Photo or PDF', async () => {
  screenWidth(false);
  renderAt('/group/scan');
  expect(await screen.findByRole('button', { name: cap.take })).toBeVisible();
  expect(screen.getByRole('button', { name: en.scan.pdf.choose })).toBeVisible();
  expect(screen.queryByText(cap.dropTitle)).toBeNull();
});
