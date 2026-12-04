# End-to-end tests

These tests run the real web app against the real API. Two browser contexts act as two phones.

| Test | What it proves |
|---|---|
| 01 create and join | A link opens "Who are you?". The token leaves the address bar. Both phones list the same members. |
| 02 online expense | An expense syncs to the other phone. Balances match and show two transfers. |
| 03 offline then sync | An expense saved offline survives an offline reload. It syncs when the signal returns. |
| 04 lost response | A push whose answer is lost is retried. One copy exists on both phones and on the server. |
| 05 conflict | Two offline edits of one amount end with the later change. A conflict notice shows. |
| 06 partial settlement | A part payment lowers the balance and leaves the right transfers on both phones. |
| 07 item split | The wireframe receipt saves Ana 14.58, Ben 16.50, and Chloe 5.22. |
| 08 no third party | No request leaves the origin. No CSP violation. No token in any URL. |
| 09 multiple payers | A 60.00 dinner paid 40.00 by Ana and 20.00 by Ben syncs. Both phones show Ana +20.00, Ben 0.00, Chloe -20.00. |
| 10 rollback | Device A edits an amount. Device B undoes it from the activity log. Both phones show the old amount and equal balances. The log keeps three entries. |
| 11 roster and presets | Chloe's last day is set. A later expense leaves her out and a preset drops and rescales. The old expense and her balance stay. Both phones agree. |
| 12 PIN and new link | A sets a PIN and gets a new link. The old link gets 401. Offline B comes back held, pastes the new link, enters the PIN, and its waiting expense syncs to A. |

The harness builds the web app. It starts the API on in-memory PGlite and a static server on random ports.
The static server sends the real security headers from `config/security-headers.caddy`.
It also proxies `/v1` to the API, so the browser sees one origin.

Run the suite from the repository root:

    pnpm --filter @balance/e2e exec playwright test --trace off

Set `E2E_SKIP_BUILD=1` to reuse an existing `apps/web/dist`.
