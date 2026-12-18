import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';
import type { ScanCall, ScanControl, TickResult } from '../harness/control-server.ts';
import { ENV_API_URL, ENV_BASE_URL, ENV_CONTROL_URL, required } from '../harness/paths.ts';
import { startServers } from '../harness/start-servers.ts';

/** Phone viewport of every device. */
export const PHONE = { width: 390, height: 844 } as const;

/** One simulated phone: its own browser context (own storage, service worker, network). */
export interface Device {
  name: string;
  context: BrowserContext;
  page: Page;
}

/** Everything the run watched on all devices. */
export interface Watch {
  /** Console errors, page errors, and CSP violation events. */
  problems: string[];
  /** Every request URL the browser made, page and service worker. */
  requests: string[];
  /** Secrets (group tokens) that must never appear in a request URL. */
  secrets: Set<string>;
  /** Console errors that match one of these are expected in this test (named in the test). */
  allowConsole: RegExp[];
  /** Skip the final check for CSP violations (only the test that provokes one sets this). */
  expectCspViolations: boolean;
}

interface Fixtures {
  /**
   * Freezes the clock of every new device at this ISO time (spec 49 uses the design fixture's,
   * so dates match the boards). Timers still run. The server's own times (`server_ts` in API
   * answers, shown on Activity) read the same time too; the log is ordered by `seq`, never by
   * them. Undefined: the real clock.
   */
  frozenClock: string | undefined;
  /** The window size of every new device. */
  phone: { width: number; height: number };
  /** Opens a new isolated phone. */
  newDevice: (name: string) => Promise<Device>;
  /** Collected problems and requests. Checked after every test. */
  watch: Watch;
  /** Base URL of the web app (same origin as the API proxy). */
  appUrl: string;
  /** URL of the API port itself, for direct reads of the server log. */
  apiUrl: string;
  /**
   * Runs one tick of the recurring worker against the harness database, with `now` as the clock
   * (an ISO time), for the bills of one group: parallel specs share the database, so a tick of
   * every group would post their bills too. The tick posts the runs that are due at that time. Test-only: the control
   * server exists only in the harness process, not in apps/api.
   */
  runWorkerTick: (now: string, groupId: string) => Promise<TickResult>;
  /**
   * Stores provider rates (base EUR) in the rate table of the API, by day: `{ '2026-12-04':
   * { GBP: '0.8571' } }`. The rates route serves them to the devices. Test-only, like the tick.
   */
  seedRates: (days: Record<string, Record<string, string>>) => Promise<void>;
  /**
   * Sets the fake scan runtime of the harness. The scan is OFF unless a test turns it on:
   * `setScan({ on: true, answer: '{"items":[...]}' })`. The fake model returns `answer` for every
   * image. `failure` (a reason code) fails jobs, and `delayMs` keeps them running. The scan goes
   * back to off when the test ends. A spec that turns the scan on goes in the `scan` project
   * (playwright.config.ts), whose workers each have their own harness.
   */
  setScan: (control: ScanControl) => Promise<void>;
  /** The photos (types and byte sizes) of each scan that the fake runtime read since `setScan`. */
  scanCalls: () => Promise<ScanCall[]>;
  /**
   * Turns the public demo group of the harness on or off (D36). Off is the default, and the
   * fixture turns it off (which removes the demo group) when the test ends.
   */
  setDemo: (on: boolean) => Promise<void>;
  /** Replaces the demo group now, as `balance-admin demo reset` does. Returns the new group ID. */
  resetDemo: () => Promise<{ groupId: string; replaced: string | null }>;
}

/** The addresses of the harness a test talks to. */
interface Harness {
  web: string;
  api: string;
  control: string;
}

interface WorkerFixtures {
  /**
   * Each worker of the project starts its own harness process (database, API, fake scan runtime)
   * instead of sharing the one of the global setup. The scan specs set it: the fake scan runtime
   * is one state a process, so with a harness each they run in parallel.
   */
  ownHarness: boolean;
  /** The harness of this worker: the shared one, or its own with `ownHarness`. */
  harness: Harness;
}

/** The worker options that playwright.config.ts may set for a project. */
export type HarnessOptions = Pick<WorkerFixtures, 'ownHarness'>;

// Runs in every page before any script: report CSP violations as console errors.
const CSP_REPORTER = `
  document.addEventListener('securitypolicyviolation', (e) => {
    console.error('securitypolicyviolation: ' + e.violatedDirective + ' ' + e.blockedURI);
  });
`;

/** Every `server_ts` in a JSON value set to `at`. */
function restamp(value: unknown, at: string): unknown {
  if (Array.isArray(value)) return value.map((v) => restamp(v, at));
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [
      k,
      k === 'server_ts' && typeof v === 'string' ? at : restamp(v, at),
    ]),
  );
}

/** The device's clock stands at `at`, and the API's answers carry that time as server time. */
async function freezeClock(context: BrowserContext, at: string): Promise<void> {
  await context.clock.setFixedTime(at);
  const iso = new Date(at).toISOString();
  // Pull and push answers; the live stream is left alone (a fetched route would buffer it).
  await context.route(/\/v1\/groups\/[^/]+\/events(\?|$)/, async (route) => {
    const response = await route.fetch().catch(() => undefined);
    // The context closed while the request was out.
    if (response === undefined) return;
    if (!(response.headers()['content-type'] ?? '').includes('application/json')) {
      return route.fulfill({ response });
    }
    return route.fulfill({ response, json: restamp(await response.json(), iso) });
  });
}

export const test = base.extend<Fixtures, WorkerFixtures>({
  ownHarness: [false, { option: true, scope: 'worker' }],
  harness: [
    async ({ ownHarness }, use) => {
      if (!ownHarness) {
        await use({
          web: required(ENV_BASE_URL),
          api: required(ENV_API_URL),
          control: required(ENV_CONTROL_URL),
        });
        return;
      }
      const own = await startServers();
      const at = (port: number) => `http://127.0.0.1:${port}`;
      await use({ web: at(own.web), api: at(own.api), control: at(own.control) });
      await own.stop();
    },
    { scope: 'worker' },
  ],
  frozenClock: [undefined, { option: true }],
  phone: [PHONE, { option: true }],
  appUrl: async ({ harness }, use) => {
    await use(harness.web);
  },
  apiUrl: async ({ harness }, use) => {
    await use(harness.api);
  },

  runWorkerTick: async ({ harness }, use) => {
    const { control } = harness;
    await use(async (now, groupId) => {
      const query = new URLSearchParams({ now, group: groupId });
      const response = await fetch(`${control}/tick?${query}`, {
        method: 'POST',
      });
      if (!response.ok) throw new Error(`worker tick failed with status ${response.status}`);
      return (await response.json()) as TickResult;
    });
  },

  seedRates: async ({ harness }, use) => {
    const { control } = harness;
    await use(async (days) => {
      const response = await fetch(`${control}/rates`, {
        method: 'POST',
        body: JSON.stringify(days),
      });
      if (!response.ok) throw new Error(`seeding rates failed with status ${response.status}`);
    });
  },

  setScan: async ({ harness }, use) => {
    const { control } = harness;
    const send = async (body: ScanControl): Promise<void> => {
      const response = await fetch(`${control}/scan`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      if (!response.ok)
        throw new Error(`setting the fake scan failed with status ${response.status}`);
    };
    await use(send);
    await send({ on: false });
  },

  scanCalls: async ({ harness }, use) => {
    const { control } = harness;
    await use(async () => {
      const response = await fetch(`${control}/scan`);
      if (!response.ok)
        throw new Error(`reading the fake scan failed with status ${response.status}`);
      return ((await response.json()) as { calls: ScanCall[] }).calls;
    });
  },

  setDemo: async ({ harness }, use) => {
    const { control } = harness;
    const send = async (on: boolean): Promise<void> => {
      const response = await fetch(`${control}/demo`, {
        method: 'POST',
        body: JSON.stringify({ on }),
      });
      if (!response.ok) throw new Error(`setting the demo failed with status ${response.status}`);
    };
    await use(send);
    await send(false);
  },

  resetDemo: async ({ harness }, use) => {
    const { control } = harness;
    await use(async () => {
      const response = await fetch(`${control}/demo/reset`, { method: 'POST' });
      if (!response.ok) throw new Error(`resetting the demo failed with status ${response.status}`);
      return (await response.json()) as { groupId: string; replaced: string | null };
    });
  },

  watch: [
    async ({ appUrl }, use) => {
      const watch: Watch = {
        problems: [],
        requests: [],
        secrets: new Set(),
        allowConsole: [],
        expectCspViolations: false,
      };
      await use(watch);

      // Run-wide checks (test 8 and every other test): same origin only, no token in a URL,
      // no console error, no CSP violation.
      const origin = new URL(appUrl).origin;
      const outside = watch.requests.filter((url) => {
        const scheme = new URL(url).protocol;
        if (scheme === 'data:' || scheme === 'blob:' || scheme === 'about:') return false;
        return new URL(url).origin !== origin;
      });
      expect(outside, 'requests outside the app origin').toEqual([]);

      const leaking = watch.requests.filter((url) =>
        [...watch.secrets].some((secret) => url.includes(secret)),
      );
      expect(leaking, 'requests with a token in the URL').toEqual([]);

      const unexpected = watch.problems.filter((problem) => {
        if (watch.allowConsole.some((re) => re.test(problem))) return false;
        const isCsp = /securitypolicyviolation|violates the following Content Security Policy/.test(
          problem,
        );
        if (watch.expectCspViolations && isCsp) return false;
        return true;
      });
      expect(unexpected, 'console errors and CSP violations').toEqual([]);
    },
    { auto: true },
  ],

  newDevice: async ({ browser, appUrl, watch, frozenClock, phone }, use) => {
    const contexts: BrowserContext[] = [];
    await use(async (name) => {
      const context = await browser.newContext({
        baseURL: appUrl,
        viewport: phone,
        locale: 'en-GB',
        timezoneId: 'Europe/London',
        permissions: ['clipboard-read', 'clipboard-write'],
        // Taps and screens land at once (styles/motion.css stands still under reduced motion), so
        // a test that measures or drags right after a tap never catches a sheet mid-rise. The
        // moves still run through the router's view transitions; test/screen-moves covers them.
        reducedMotion: 'reduce',
      });
      contexts.push(context);
      if (frozenClock !== undefined) await freezeClock(context, frozenClock);
      await context.addInitScript(CSP_REPORTER);
      context.on('request', (request) => watch.requests.push(request.url()));
      const page = await context.newPage();
      page.on('console', (message) => {
        if (message.type() !== 'error') return;
        // A failed download says only that it failed; its address is in the location.
        const from = message.location().url;
        watch.problems.push(`[${name}] ${message.text()}${from === '' ? '' : ` (${from})`}`);
      });
      page.on('pageerror', (error) => watch.problems.push(`[${name}] pageerror: ${error.message}`));
      return { name, context, page };
    });
    await Promise.all(contexts.map((context) => context.close()));
  },
});

export { expect };
