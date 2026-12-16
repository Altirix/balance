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
| The Board vs app page is current                    | `pnpm test` (`tools/ci/test/design-docs.test.ts`) | `docs/design/README.md` does not match `screens.json`, the boards and the app pictures, or the pictures are over their size budget. |

## Elements and drift

Each screen can list `elements`: what its board shows, found in the app by `role` and `name`, or by `text`. A name or text written as `/source/flags` is a regular expression.

An element with a `drift` note is one the app does not match yet. The note says how the app differs. The e2e check reports it. When the app catches up, the check fails until the note is removed, so the list of differences stays true.

## A screen with no board

A new route, or a new state of a screen that the canvas does not show, needs its board first. Add the board to the canvas, export its picture to `boards/`, and pair it in `screens.json`. Until then the route stays under `gaps`, with the board it needs.

## Refresh a board picture

Export the light phone board from the canvas at 390 by 902 pixels, and save it as `boards/<Board name>.png`.

## Board vs app page

[docs/design/README.md](../docs/design/README.md) shows every screen's board next to the app, light and dark. `pnpm design:docs` takes new app pictures with spec 49 and writes the page. After a change to `screens.json` alone, `pnpm design:docs --page-only` rewrites the page from the pictures already there. The app pictures are WebP, and one is only replaced when its pixels changed, so the folder stays small. Its settings and size budget are under `docs` in `review.config.json`.

## Shared parts

[docs/design/components.md](../docs/design/components.md) is the reference for the common modules (cards, rows, tabs, chips, avatars, buttons, fields, notices, footer, sheet): what each is, its component and props, where screens use it, its measured spacing, and pictures light and dark. The parts are listed in `parts.json`; the gallery `apps/web/parts.html` (`pnpm --filter @balance/web dev`, then `/parts.html`) draws them with the real components. `pnpm design:parts` takes the pictures and writes the page (`--page-only` after a `parts.json` or component change). On the canvas they are the page "Shared parts", one `Part…` board each.

`pnpm style:check` fails when a screen stylesheet restyles a part's size or spacing, or adds its own chip, pill, tabs, avatar, notice or footer. Use the part instead. A restyle that belongs to the design goes under the part's `variants`; a copy that still has to move goes under `oneOffs`, with the part and a follow-up. Both lists fail when an entry is gone.

## Fast checks while you work

CI stays the final gate. While you iterate, these are quicker:

| Command | Takes | What it gives |
| ------- | ----- | ------------- |
| `pnpm style:check` | ~3 s, no browser | Fails on a colour token with no dark value (or a dark one with no light one), text below 4.5:1 on its background in either theme (any rule that sets both), a `var(--x)` that nothing sets, a fallback that differs from its token, a colour written outside the tokens, or a class name no stylesheet styles. Allowed exceptions, each with its reason: `apps/web/style-check.config.json`. |
| `pnpm design:review` | ~20 s, or a few minutes the first time on a new base | One review sheet per screen in `test-results/design-review/`. |

## Review sheets

`pnpm design:review` runs spec 49 on this checkout and on the base commit (`origin/main`, in a temporary worktree), and writes one sheet per screen: a Light row and a Dark row, each with **Before** (base), **After** (this checkout) and **Board** panels. Areas where Before and After differ are outlined in pink and numbered on both pictures. The Before pictures are cached per base commit in `test-results/design-review-cache/`, so only the first run after `main` moves builds it.

```bash
pnpm design:review --screens balances,expenses     # some screens (ids from screens.json)
pnpm design:review --themes dark --reuse-after     # recompose from the last After pictures
pnpm design:review --notes notes.json              # "Changed:" lines and hand-drawn boxes
pnpm design:review --no-before                     # app and board only
```

A notes file gives each screen its "Changed:" line, and boxes (`[x, y, width, height]` in the picture's pixels) for areas the pixel comparison cannot find, such as app against board:

```json
{ "balances": { "changed": "Settle up moved into the card head", "light": { "Board": [[20, 760, 350, 60]] } } }
```

Without notes, the line says how many areas were outlined.

Any other sheet (A/B options, board against board) comes from a sheet file. Paths in it are relative to the file. A panel with `diffWith` is compared pixel by pixel with the panel of that label:

```bash
pnpm design:review compose sheet.json
```

```json
{
  "title": "Settle up: A or B",
  "out": "settle-ab.png",
  "rows": [
    {
      "title": "Light",
      "changed": "B moves the payment details into the card",
      "panels": [
        { "label": "Option A", "image": "SettleUpA.png", "diffWith": "Option B" },
        { "label": "Option B", "image": "SettleUpB.png", "diffWith": "Option A" }
      ]
    }
  ]
}
```

Settings (base, themes, extra board folders, highlight colour, comparison thresholds) are in `design/review.config.json`. Dark board pictures are not in `boards/` yet; `boardDirs` adds the folder they are exported to.

Spec 49 takes the pictures with `DESIGN_SHOTS_DIR` (bare screenshots) and `DESIGN_THEMES=light,dark`. Dark is the system setting, which the app follows, so no patch is needed. On pull requests CI still uploads `design-compare` (light only).

