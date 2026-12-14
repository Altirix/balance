import { render, screen } from '@testing-library/react';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { getScanStatus, startScan } from '../src/api/scan';
import type { ScanLimits } from '../src/features/scan/run';
import { resetScanStatus } from '../src/features/scan/status';
import { en } from '../src/i18n/en';
import { resetAll, seedGroup } from './helpers';

/*
 * The public demo group (D36) never offers the server reader, whatever the server scan is set to.
 * Reading on this device stays. The server refuses a demo scan as well (apps/api test).
 */

vi.mock('../src/api/scan', () => ({
  getScanStatus: vi.fn(),
  startScan: vi.fn(),
  readScanJob: vi.fn(),
}));

const c = en.scan.capture;
const HOSTED: ScanLimits = {
  enabled: true,
  max_image_bytes: 2_097_152,
  max_image_side: 4096,
  scans_per_group_per_day: 20,
  provider: 'anthropic',
  max_photos: 4,
  max_total_image_bytes: 8_000_000,
};
const DEMO = { resets_at: '2026-12-07T18:00:00.000Z', reset_hours: 6 };

function renderScan() {
  const router = createMemoryRouter(routes, { initialEntries: ['/group/scan'] });
  render(<App router={router} />);
}

beforeEach(() => {
  resetScanStatus();
  vi.mocked(getScanStatus).mockReset().mockResolvedValue(HOSTED);
  vi.mocked(startScan).mockReset();
});
afterEach(resetAll);

describe('receipt scan in the demo group (D36)', () => {
  it('offers only the reader on this device, and says why', async () => {
    await seedGroup({ demo: DEMO });
    renderScan();
    expect(await screen.findByText(en.demo.refused.serverReader)).toBeVisible();
    expect(screen.queryByText(c.modeLegend)).toBeNull();
    expect(screen.queryByText(en.common.externalLlm)).toBeNull();
    expect(startScan).not.toHaveBeenCalled();
  });

  it('a normal group on the same server offers the server reader', async () => {
    await seedGroup();
    renderScan();
    expect(await screen.findByText(en.common.externalLlm)).toBeVisible();
    expect(screen.queryByText(en.demo.refused.serverReader)).toBeNull();
  });
});
