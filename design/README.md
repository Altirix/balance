# Design map

The app's look comes from the design canvas "Balance redesign mockup". This folder ties the app to it.

| File           | What it holds                                                                                |
| -------------- | -------------------------------------------------------------------------------------------- |
| `screens.json` | Every route of the web app, paired with its boards, or listed under `gaps` with the board it needs. |
| `boards/`      | A picture of each light phone board, exported from the canvas.                               |

## What the checks do

| Check                                               | Where it runs                                    | Fails when                                                                                   |
| --------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| Every route has a board or a listed gap             | `pnpm test` (`tools/ci/test/design-map.test.ts`) | A route is in neither list, a listed route is gone, or a board has no picture in `boards/`.  |
| The app shows what each board shows                 | e2e spec `49-design-match.spec.ts`               | An element of a board is missing in the app, or an element marked `drift` now shows.         |
| App and board side by side                          | e2e job on pull requests                         | Never. It uploads one picture per screen as the `design-compare` artifact, for review.       |

## Elements and drift

Each screen can list `elements`: what its board shows, found in the app by `role` and `name`, or by `text`. A name or text written as `/source/flags` is a regular expression.

An element with a `drift` note is one the app does not match yet. The note says how the app differs. The e2e check reports it. When the app catches up, the check fails until the note is removed, so the list of differences stays true.

## A screen with no board

A new route, or a new state of a screen that the canvas does not show, needs its board first. Add the board to the canvas, export its picture to `boards/`, and pair it in `screens.json`. Until then the route stays under `gaps`, with the board it needs.

## Refresh a board picture

Export the light phone board from the canvas at 390 by 902 pixels, and save it as `boards/<Board name>.png`.
