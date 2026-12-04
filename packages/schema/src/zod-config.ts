import { z } from 'zod';

/**
 * Turns off Zod's generated-code fast path. That path probes `new Function`, which a strict
 * Content-Security-Policy (script-src 'self', no 'unsafe-eval') reports as a violation (D24).
 */
z.config({ jitless: true });
