import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ScanJobCreatedResponse,
  ScanJobResponse,
  ScanStatusResponse,
  type ScanDraft,
} from '@balance/schema';
import { DEFAULT_LIMITS, type LimitsConfig } from '../../src/config';
import {
  parseScanConfig,
  scanLimitIssues,
  scanProviderOf,
  type ScanProviderRegistry,
} from '../../src/scan/config';
import type { ScanConfig, ScanImage, ScanProvider } from '../../src/scan/provider';
import { SCAN_PROVIDER_REGISTRY } from '../../src/scan/config';
import { createScanService, type ScanService } from '../../src/scan/service';
import { openTestDb, type TestDb } from '../db/helpers';
import { createGroup, makeApp, socket } from '../security/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';
import { png } from './png';

/*
 * A provider added the way docs/guide/developer-guide.md says: one module that exports a
 * `ScanProvider`, one line in the registry. The config, the limits check, the service and the
 * routes use it with no other change. No network.
 */

const IP = '198.51.100.40';

/** The settings of the fake provider: its own key on top of the shared ones. */
interface FakeConfig extends ScanConfig {
  provider: 'fake';
  endpoint: string;
}

/** A fake server: it answers each job with a fixed draft, and records the photos it got. */
function fakeProvider() {
  const seen: ScanImage[][] = [];
  const draft: ScanDraft = {
    currency: 'EUR',
    items: [{ name: 'Tea', quantity: 1, unit_minor: 250, line_minor: 250 }],
    tax_minor: 0,
    tip_minor: 0,
    discount_minor: 0,
    total_minor: 250,
  };
  const provider: ScanProvider = {
    id: 'fake',
    envKeys: ['SCAN_FAKE_ENDPOINT'],
    configure(get, shared, issues) {
      const endpoint = get('SCAN_FAKE_ENDPOINT');
      if (endpoint === undefined) {
        issues.push('SCAN_FAKE_ENDPOINT is required when SCAN_PROVIDER is fake');
        return null;
      }
      const config: FakeConfig = {
        provider: 'fake',
        model: 'fake-1',
        sentTo: null,
        maxPhotos: 2,
        endpoint,
        ...shared,
      };
      return config;
    },
    limitIssues: (limits) =>
      limits.maxImageSide > 2000 ? ['scan.maxImageSide must be at most 2000 for fake'] : [],
    open: (config) => ({
      maxPhotos: config.maxPhotos,
      nameItems: () => Promise.resolve([]),
      async read(images, options) {
        expect((config as FakeConfig).endpoint).toBe('http://fake.test');
        expect(options.baseCurrency).toMatch(/^[A-Z]{3}$/);
        seen.push([...images]);
        return { draft, warnings: [] };
      },
    }),
  };
  return { provider, seen, draft };
}

function read(env: Record<string, string>, registry: ScanProviderRegistry) {
  const issues: string[] = [];
  const config = parseScanConfig((k) => env[k], issues, registry);
  return { config, issues };
}

let t: TestDb;
const services: ScanService[] = [];

beforeEach(async () => {
  t = await openTestDb();
});

afterEach(async () => {
  for (const s of services.splice(0)) s.close();
});

describe('a server provider added through the registry', () => {
  it('is chosen by SCAN_PROVIDER, reads its own keys, and refuses those of another', () => {
    const { provider } = fakeProvider();
    const registry = new Map([...SCAN_PROVIDER_REGISTRY, [provider.id, provider]]);

    const { config, issues } = read(
      { SCAN_PROVIDER: 'fake', SCAN_FAKE_ENDPOINT: 'http://fake.test' },
      registry,
    );
    expect(issues).toEqual([]);
    expect(config).toMatchObject({ provider: 'fake', endpoint: 'http://fake.test', maxPhotos: 2 });
    expect(scanProviderOf({ provider: 'fake' }, registry)).toBe(provider);

    // The list of the error comes from the registry.
    expect(read({ SCAN_PROVIDER: 'nope' }, registry).issues).toEqual([
      `SCAN_PROVIDER must be one of: ${[...SCAN_PROVIDER_REGISTRY.keys(), 'fake'].join(', ')}`,
    ]);
    // Its own check, a key of another provider, and its key with the scan off.
    expect(read({ SCAN_PROVIDER: 'fake' }, registry).issues).toEqual([
      'SCAN_FAKE_ENDPOINT is required when SCAN_PROVIDER is fake',
    ]);
    expect(
      read(
        { SCAN_PROVIDER: 'fake', SCAN_FAKE_ENDPOINT: 'http://fake.test', ANTHROPIC_API_KEY: 'k' },
        registry,
      ).issues,
    ).toEqual(['ANTHROPIC_API_KEY is set but SCAN_PROVIDER is fake. Remove the key']);
    expect(read({ SCAN_FAKE_ENDPOINT: 'x' }, registry).issues).toEqual([
      'SCAN_FAKE_ENDPOINT is set but SCAN_PROVIDER is not. Set it, or remove the key',
    ]);
    // Its limits check comes after the shared one.
    expect(scanLimitIssues('fake', DEFAULT_LIMITS.scan, registry)).toEqual([
      'scan.maxImageSide must be at most 2000 for fake',
    ]);
  });

  it('reads scans behind the real routes, through the service', async () => {
    const { provider, seen, draft } = fakeProvider();
    const registry = new Map([[provider.id, provider]]);
    const config = read(
      { SCAN_PROVIDER: 'fake', SCAN_FAKE_ENDPOINT: 'http://fake.test' },
      registry,
    ).config;
    if (config === null) throw new Error('no config');

    const limits: LimitsConfig = PERMISSIVE_TEST_LIMITS;
    const service = createScanService({
      reader: scanProviderOf(config, registry).open(config),
      provider: config.provider,
      settings: config,
      limits: limits.scan,
      maxTrackedKeys: 1000,
    });
    services.push(service);
    const app = makeApp(t, limits, { scan: service });

    const status = ScanStatusResponse.parse(await (await app.request('/v1/scan/status')).json());
    expect(status).toMatchObject({ enabled: true, provider: 'fake', max_photos: 2 });

    const g = await createGroup(app);
    const fd = new FormData();
    for (let i = 0; i < 2; i += 1) {
      fd.append('photo', new Blob([new Uint8Array(png(640, 480))], { type: 'image/png' }), `p${i}`);
    }
    const res = await app.request(
      `/v1/groups/${g.id}/scan`,
      { method: 'POST', headers: { authorization: `Bearer ${g.token}` }, body: fd },
      socket(IP),
    );
    expect(res.status).toBe(202);
    const id = ScanJobCreatedResponse.parse(await res.json()).job_id;
    let job = ScanJobResponse.parse({ job_id: id, status: 'queued' });
    for (let i = 0; i < 100 && (job.status === 'queued' || job.status === 'running'); i += 1) {
      await new Promise((ok) => setTimeout(ok, 5));
      const got = await app.request(
        `/v1/groups/${g.id}/scan/${id}`,
        { headers: { authorization: `Bearer ${g.token}` } },
        socket(IP),
      );
      job = ScanJobResponse.parse(await got.json());
    }
    expect(job).toEqual({ job_id: id, status: 'done', draft, warnings: [] });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.map((p) => p.mime)).toEqual(['image/png', 'image/png']);
  });
});
