import { z } from 'zod/mini';

/**
 * Turns off Zod's generated-code fast path. That path probes `new Function`, which a strict
 * Content-Security-Policy (script-src 'self', no 'unsafe-eval') reports as a violation (D24).
 */
z.config({ jitless: true });

/**
 * `zod/mini` ships no error texts: load the English ones, so issue messages (returned by the API
 * and shown in errors) are the same as with classic Zod.
 */
z.config(z.locales.en());
