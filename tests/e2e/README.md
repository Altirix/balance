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
| 13 recurring catch-up | A monthly bill posts three missed runs on a worker tick. Both phones show three expenses in date order and balances that sum to zero. A second tick adds nothing. A paused bill adds nothing. After a resume date, the next run posts once. |
| 14 image pipeline | A photo with EXIF orientation, GPS, XMP, and a comment comes out upright, at most 1600 px, WebP, with no metadata. Small photos are not scaled up. PNG alpha is kept. Bad input gets typed errors. The canvas, Image, and JPEG fallbacks work. The test loads the module from source through `page.route` under the real CSP. |
| 15 live update | A adds an expense and B shows it within 3 seconds with no reload. A worker tick post reaches both phones the same way. A new link closes B's stream, and B shows the held state without a reload. |
| 18 multi currency | A saves a EUR expense in a GBP group with no rate for today. It is provisional on both phones. After the provider has today's rate and a sync, the rate is final, a notice shows, and both phones show equal balances that sum to 0. A new EUR expense gets the final rate. |
| 27 receipt scan | The scan is off by default: no button and no error. With a canned model answer, phone A scans a receipt, fixes a total mismatch with an adjustment line, and saves an open receipt. A and B tap items on the assign screen at the same time, both phones show the same balances, and Ben settles. A quota refusal and a busy refusal show their messages and the by hand way, which saves a typed receipt. A failed scan job shows its message. |
| 28 assign items | Ana saves a dinner and clears her items, so it is an open receipt. Ben's phone shows the badge and balances of 0. Both phones tap different lines and one shared line at once. Both end with the same lines, totals, and balances, the receipt counts, the activity log has one row for Ben's taps, and no tap has a conflict flag. |
| 33 multi photo | The test draws three overlapping pictures of one coded receipt and picks them out of order. The real reader reads them one at a time. The review shows "3 photos, 8 items", the 8 prices in receipt order, and the right total. Removing a photo and adding it back joins them again. No scan request is made and no photo is in the session storage. |
| 34 camera scan | The test draws a long coded receipt and makes a video of it moving down. A second Chromium plays it as its fake camera under the real headers. The guided camera outlines the paper, says "Move down the receipt slowly", and takes three photos by itself. The joined preview has the measured height. The real reader shows 15 prices in order and the right total. No scan request is made. |
| 40 demo group | With the demo off, the start page has no demo entry and `GET /v1/demo` is 404. With it on, a phone opens the demo from the start page, sees the sample expenses and the demo notice, adds an expense, and finds no PIN or delete in Settings. After a reset by the server, the phone says the demo was reset, and the start page opens a fresh copy without the phone's expense. |
| 47 category suggestion | "Thames Water" picks Utilities › Water with a Suggested mark. A pick by hand stops the suggestion for that form. The group's own earlier choice for "Tesco" beats the built-in words. An edit keeps the stored category. |
| 51 desktop layout | On a wide window: a new group's side cards stay inside the 380px column. Opening expenses beside a scrolled list keeps the list where it was, the panel floats under the header, and Escape closes it. A long expense title wraps clear of the edit and close buttons, and the panel never scrolls sideways. A payment opens beside the list and × closes it. Edit expense opens beside a narrower list (40:60), with Save in view and the list still in reach. A scan's New expense gives out the items in its Items tab (no Assign items screen): a row tick assigns, Edit opens the item beside the form, and the amount follows the item's new price. A new item beside the receipt joins the list only once Save item is pressed. Large amounts stay inside the Summary cards on one line, and category amounts line up with or without a chevron. A large total on the group card keeps clear of the expense count beside it. |

The harness builds the web app. It starts the API on in-memory PGlite and a static server on random ports.
The static server sends the real security headers from `config/security-headers.caddy`.
It also proxies `/v1` to the API, so the browser sees one origin. Responses stream chunk by chunk, so the live update stream works through it. The API hears new heads through the `LISTEN` of PGlite.

Run the suite from the repository root:

    pnpm --filter @balance/e2e exec playwright test --trace off

Set `E2E_SKIP_BUILD=1` to reuse an existing `apps/web/dist`.

Every browser launch takes its options from `tools/ci/src/chromium.ts`. When the Chromium build that matches this Playwright is not installed, it uses an installed one instead: `BALANCE_CHROMIUM=<path>` if set, else the first path in `tools/ci/chromium.config.json` that exists (the cloud box ships another Playwright's Chromium in `/opt/pw-browsers`). CI installs the matching build, so it never uses the fallback. No symlinks or `PLAYWRIGHT_BROWSERS_PATH` changes are needed.

The harness also starts a test-only control server on 127.0.0.1. It exists only in the harness process, never in `apps/api`. The `runWorkerTick(now, groupId)` fixture calls it to run one real tick of the recurring worker against the harness database, with `now` as the clock and only the bills of that group (parallel specs share the database). The `seedRates(days)` fixture stores provider rates (base EUR) in the rate table of the harness database, so `GET /v1/rates` serves them.

The control server also has `POST /scan`, for the fake scan runtime of the harness. The scan is OFF by default: the scan routes answer 404 and `GET /v1/scan/status` says `enabled: false`. The `setScan({ on, answer, failure, delayMs })` fixture turns it on for one test and switches it off again when the test ends. The fake runtime calls no model and no network. It returns `answer` (the text of a model answer) for every image.

The control server also has `POST /demo` and `POST /demo/reset`, for the public demo group. The demo is OFF by default, so no other test sees a demo entry. The `setDemo(on)` fixture turns it on for one test and off again when the test ends, which removes the demo group. The `resetDemo()` fixture replaces the demo group at once, as `balance-admin demo reset` does.
