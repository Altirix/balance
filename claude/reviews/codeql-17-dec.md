# CodeQL findings, 17 Dec

Scan: CodeQL 2.27.7, `security-extended`, `.github/codeql/codeql-config.yml`, on `main` at 99ab7ea. Four findings. After this change the same scan finds none, so nothing needs to be dismissed.

| Rule | Where | Verdict | Change |
| --- | --- | --- | --- |
| `js/polynomial-redos` | `apps/api/src/storage/s3.ts`, endpoint trim | Real, low risk | A loop replaces `/\/+$/`. |
| `js/client-side-request-forgery` | `scan/ocr/paddle-worker-core.ts`, `fetch(url)` | Not exploitable | The worker makes its file URLs and pins itself. |
| `js/missing-origin-check` | `import/import.worker.ts` | Not exploitable | Sender check and shape check. |
| `js/missing-origin-check` | `scan/ocr/paddle.worker.ts` | Not exploitable | Sender check and shape check. |

## Why the worker findings were not exploitable

`js/missing-origin-check` is for `window` message handlers: any page with a reference to a window can post to it. A dedicated worker is different:

1. Only the `Worker` object that made the worker can post to it. Both are made in module scope (`import/runner.ts`, `scan/ocr/paddle-engine.ts`) and never exported or transferred.
2. No `MessagePort` reaches either worker.
3. A worker script must be of the page's origin, and the CSP has `worker-src 'self'`. Another site cannot run these scripts as its own worker.
4. In a dedicated worker `event.origin` is empty, or the page's own origin.

The page built the OCR file URLs from `location.origin`, so the request-forgery path had no outside input.

## What keeps it that way

Each assumption above is now held by code, so a later change that breaks one fails CI.

| Assumption | Guard | Fails in |
| --- | --- | --- |
| Messages come from the owning page | `fromOwnerPage` in `apps/web/src/workers/owner-message.ts`. A message of another origin is dropped. | `worker-messages.test.ts` |
| Every worker entry checks the sender | A test lists the worker entries that read messages and checks each calls `fromOwnerPage`. A new worker must be added to the list. | `worker-messages.test.ts` |
| Messages have the expected shape | `isWorkerRequest` (import) and `isPaddleRead` (OCR). Any other message is dropped unanswered. | `worker-messages.test.ts`, `ocr-paddle.test.ts` |
| No URL or pin comes from a message | The OCR worker makes `paddleFiles(own origin)` itself. The message holds only the picture, threads and detector size. | `ocr-paddle.test.ts` |
| No shared worker or port | ESLint `no-restricted-globals`: `SharedWorker`, `MessageChannel`, `MessagePort` in `apps/web/src`. | `pnpm lint` |
| Workers are made in known files only | ESLint `no-restricted-syntax` on `new Worker`, off only in `runner.ts`, `paddle-engine.ts` and `pdf/lib.ts`. | `pnpm lint` |
| Worker scripts are same-origin | CSP `worker-src 'self'`. | `csp.test.ts` |
| A new unchecked handler or tainted fetch | The CodeQL workflow on every pull request. | CodeQL |

`BroadcastChannel` stays allowed: `db/live.ts` uses it between tabs, and it is same-origin by design.
