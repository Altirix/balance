import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { en } from '../src/i18n/en';

/* The scan screen as a member uses it. The fakes of its edges are in scan-edges.ts. */

/** Opens the scan screen. */
export function renderScan(path = '/group/scan') {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

/** A photo from the gallery. */
export const photo = (name = 'receipt.jpg') => new File([name], name, { type: 'image/jpeg' });

/**
 * Picks photos in the gallery. The input is hidden (the "Choose" button opens it) and has the
 * same name as the camera input, so it is found by its test ID.
 */
export async function choosePhotos(...files: File[]): Promise<void> {
  await userEvent.upload(await screen.findByTestId('scan-file-input'), files);
}

/** Turns the External LLM reader on and the on-device reader off. */
export async function readOnServerOnly(): Promise<void> {
  await userEvent.click(await screen.findByRole('button', { name: en.common.externalLlm }));
  await userEvent.click(screen.getByRole('button', { name: en.common.onDeviceOcr }));
}
