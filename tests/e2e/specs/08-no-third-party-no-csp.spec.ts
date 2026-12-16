import { SECURITY_HEADERS_FILE } from '../harness/paths.ts';
import { readCaddyHeaders } from '../harness/security-headers.ts';
import { addExpense, leaveSheet, openTab, pill, startFlat, syncByReload } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { courierPdf, pdfPart } from '../support/receipt-pdf.ts';

test('a full session makes no third-party request, no CSP violation, and no token in a URL', async ({
  newDevice,
  watch,
  appUrl,
}) => {
  const { a, b } = await startFlat(newDevice, watch);

  // The page really gets the production CSP, so the checks below mean something.
  const expectedCsp = readCaddyHeaders(SECURITY_HEADERS_FILE).set['Content-Security-Policy'];
  expect(expectedCsp).toContain("script-src 'self'");
  expect(expectedCsp).not.toContain('unsafe-inline');
  // 'wasm-unsafe-eval' (D33) compiles WebAssembly only. Plain 'unsafe-eval' stays out.
  expect(expectedCsp).toContain("script-src 'self' 'wasm-unsafe-eval';");
  expect((expectedCsp ?? '').replace("'wasm-unsafe-eval'", '')).not.toContain('unsafe-eval');
  const documents = await Promise.all(
    ['/', '/group', '/g'].map((path) => a.page.request.get(new URL(path, appUrl).href)),
  );
  for (const response of documents) {
    expect(response.headers()['content-security-policy']).toBe(expectedCsp);
  }

  // Walk the screens that exist, on both phones, with real sync traffic in between.
  await openTab(a.page, 'Expenses');
  await addExpense(a.page, { title: 'Walk', amount: '12.00', paidBy: 'Ana' });
  await a.page.getByRole('link', { name: /^Walk, / }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Walk' })).toBeVisible();
  for (const tab of ['Activity', 'Summaries', 'More', 'Balances'] as const) {
    await openTab(a.page, tab);
  }
  await a.page.getByRole('link', { name: 'Settle up' }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Settle up' })).toBeVisible();
  await leaveSheet(a.page);
  await openTab(a.page, 'More');
  await a.page.getByRole('link', { name: 'Settings and privacy' }).click();
  await expect(a.page.getByText('You are Ana in Flat 12.')).toBeVisible();
  await syncByReload(b.page);
  await openTab(b.page, 'Expenses');
  await expect(b.page.getByRole('link', { name: /^Walk, / })).toBeVisible();
  await expect(pill(a.page)).toHaveText('Synced');

  // A receipt PDF (02 Architecture 13.6): pdf.js, its worker, and a standard font for the PDF's
  // font that is not embedded all come from the app's origin, under the CSP, with no error.
  await openTab(a.page, 'Expenses');
  await a.page
    .getByRole('link', { name: /^Add (the first )?expense$/ })
    .first()
    .click();
  await a.page.getByRole('link', { name: 'Scan receipt' }).click();
  const pdf = courierPdf([
    ['Corner Cafe', ''],
    ['Flat white', '3.20'],
    ['Banana bread', '2.80'],
    ['TOTAL', '6.00'],
  ]);
  await a.page.getByTestId('scan-file-input').setInputFiles([pdfPart('cafe.pdf', pdf)]);
  await expect(a.page.getByRole('heading', { level: 1, name: 'Check the receipt' })).toBeVisible({
    timeout: 120_000,
  });
  await expect(a.page.getByTestId('scan-pdf-text')).toBeVisible();
  await expect(a.page.getByLabel('Total on the receipt')).toHaveValue('6.00');
  expect(watch.requests.some((url) => url.includes('/pdfjs/6.5.438/standard_fonts/'))).toBe(true);
  expect(watch.requests.some((url) => /\/assets\/pdf\.worker-[\w-]+\.js$/.test(url))).toBe(true);
  expect(watch.requests.some((url) => /\/assets\/pdfjs-[\w-]+\.js$/.test(url))).toBe(true);
  // The PDF was read on the device: no scan request.
  expect(watch.requests.some((url) => /\/v1\/groups\/[^/]+\/scan/.test(url))).toBe(false);

  // The run so far: real API calls happened, all on the app origin.
  const origin = new URL(appUrl).origin;
  expect(watch.requests.some((url) => url.startsWith(`${origin}/v1/groups`))).toBe(true);
  expect(watch.requests.every((url) => url.startsWith(origin))).toBe(true);
  expect(watch.requests.some((url) => url.includes('#'))).toBe(false);
  expect(watch.secrets.size).toBeGreaterThan(0);
  expect(watch.problems).toEqual([]);

  // Proof that the CSP is enforced here: an inline script is blocked and reported.
  watch.expectCspViolations = true;
  const executed = await a.page.evaluate(async () => {
    const reported = new Promise<string>((resolve) => {
      document.addEventListener('securitypolicyviolation', (e) => resolve(e.violatedDirective), {
        once: true,
      });
    });
    const script = document.createElement('script');
    script.textContent = 'window.__inlineRan = true;';
    document.head.append(script);
    const directive = await reported;
    return {
      directive,
      ran: (window as unknown as { __inlineRan?: boolean }).__inlineRan === true,
    };
  });
  expect(executed.ran).toBe(false);
  expect(executed.directive).toMatch(/^script-src/);
});
