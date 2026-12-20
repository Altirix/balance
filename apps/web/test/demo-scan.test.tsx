import { screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetScanStatus } from '../src/features/scan/status';
import { en } from '../src/i18n/en';
import { resetAll, seedGroup } from './helpers';
import { HOSTED, scanServer } from './scan-edges';
import { renderAt } from './render-at';

/*
 * The public demo group (D36) never offers the server reader, whatever the server scan is set to.
 * Reading on this device stays. The server refuses a demo scan as well (apps/api test).
 */

vi.mock('../src/api/scan', () => import('./scan-edges').then((m) => m.scanApi));

const c = en.scan.capture;
const DEMO = { resets_at: '2026-12-07T18:00:00.000Z', reset_hours: 6 };

beforeEach(() => {
  resetScanStatus();
  scanServer.reset(HOSTED);
});
afterEach(resetAll);

describe('receipt scan in the demo group (D36)', () => {
  it('offers only the reader on this device, and says why', async () => {
    await seedGroup({ demo: DEMO });
    renderAt('/group/scan');
    expect(await screen.findByText(en.demo.refused.serverReader)).toBeVisible();
    expect(screen.queryByText(c.modeLegend)).toBeNull();
    expect(screen.queryByText(en.common.externalLlm)).toBeNull();
  });

  it('a normal group on the same server offers the server reader', async () => {
    await seedGroup();
    renderAt('/group/scan');
    expect(await screen.findByText(en.common.externalLlm)).toBeVisible();
    expect(screen.queryByText(en.demo.refused.serverReader)).toBeNull();
  });
});
