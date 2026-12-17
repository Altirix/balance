# CodeQL findings, 17 Dec

Scan: CodeQL 2.27.7, `security-extended`, `.github/codeql/codeql-config.yml`, on `main` at 99ab7ea. Four findings.

| Rule | Where | Verdict |
| --- | --- | --- |
| `js/polynomial-redos` | `apps/api/src/storage/s3.ts`, endpoint trim | Real, low risk. Fixed: a loop replaces `/\/+$/`. |
| `js/client-side-request-forgery` | `apps/web/src/features/scan/ocr/paddle-worker-core.ts`, `fetch(url)` | False positive. Hardened anyway. |
| `js/missing-origin-check` | `apps/web/src/features/import/import.worker.ts` | False positive. |
| `js/missing-origin-check` | `apps/web/src/features/scan/ocr/paddle.worker.ts` | False positive. |

## Why the worker findings are safe

The rule `js/missing-origin-check` is for `window` message handlers. Any page that holds a reference to a window can post to it, so the handler must check `event.origin`. A dedicated worker is different:

1. Only the `Worker` object that made the worker can post to it. Both are made in module scope (`import/runner.ts`, `scan/ocr/paddle-engine.ts`). The object is never exported, put on `window`, or transferred.
2. No `MessagePort` goes to either worker. The code has no `MessageChannel` and no `SharedWorker`.
3. The `Worker` constructor only takes a script of the page's own origin. The CSP also limits workers to `worker-src 'self'` (checked by `apps/web/test/csp.test.ts`). Another site cannot start these scripts as its own worker.
4. In a dedicated worker `event.origin` is the empty string, so an origin check would have nothing to compare.

The import worker has no network access. It parses the file the user picked and posts the result back. Bad input gives only a `failed` answer.

`js/client-side-request-forgery` follows the file URLs from the start message to `fetch`. The page is the only sender (points 1 to 3), and it builds the URLs from `location.origin` (`paddleUrls`). The worker also refuses a URL of another origin before it fetches or imports it (`ownUrl`, with a test). CodeQL does not model that check as a barrier, so the alert stays.

## Dismissal

Dismiss the three worker alerts as "false positive" with this note as the reason. A move of the flagged lines can open them again; dismiss them again with the same reason.
