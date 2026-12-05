import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** The policy of the production headers (D24, D33). Every place that sets it must match. */
const EXPECTED_CSP = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "font-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const headers = readFileSync(resolve(__dirname, '../../../config/security-headers.caddy'), 'utf8');

describe('content security policy', () => {
  it('is exactly the expected policy', () => {
    const match = /Content-Security-Policy\s+"([^"]*)"/.exec(headers);
    expect(match?.[1]).toBe(EXPECTED_CSP);
  });

  it('allows WebAssembly compile but no eval, no inline script, and no blob worker', () => {
    const csp = EXPECTED_CSP;
    expect(csp.replace("'wasm-unsafe-eval'", '')).not.toMatch(/unsafe-eval|unsafe-inline/);
    expect(csp).toContain("worker-src 'self';");
    expect(csp).not.toMatch(/worker-src[^;]*blob:/);
    expect(csp).not.toMatch(/script-src[^;]*blob:/);
    expect(csp).toContain("connect-src 'self';");
  });

  it('the Caddyfile imports the header file and sets no policy of its own', () => {
    const caddyfile = readFileSync(resolve(__dirname, '../../../config/Caddyfile'), 'utf8');
    expect(caddyfile).toContain('import security-headers.caddy');
    expect(caddyfile).not.toContain('Content-Security-Policy');
  });
});

describe('permissions policy', () => {
  it('lets only the app origin use the camera, for the guided receipt camera, and keeps the rest off', () => {
    const match = /Permissions-Policy\s+"([^"]*)"/.exec(headers);
    const features = (match?.[1] ?? '').split(',').map((f) => f.trim());
    expect(features).toContain('camera=(self)');
    for (const off of ['microphone=()', 'geolocation=()', 'display-capture=()']) {
      expect(features).toContain(off);
    }
    expect(features.filter((f) => !f.endsWith('=()'))).toEqual(['camera=(self)']);
  });
});
