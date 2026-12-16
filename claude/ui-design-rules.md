# UI work and the design canvas

The owner was let down when the navfolio redesign (PR 24) missed parts of the design and filled gaps by guessing. These rules stop that.

1. Before UI work, open the canvas "Balance redesign mockup" and `docs/design/screens.json`. Build what the board shows, screen by screen.
2. If the screen or state has no board (it is under `gaps`, or the state is not drawn), stop. Add a board to the canvas, show it to the owner, and build only after the owner agrees. Do not guess.
3. When the app now matches a `drift` element, remove the `drift` note. When the app gains an element that the board shows, add it to `elements`.
4. Before asking for review, open the `design-compare` artifact of the PR's e2e job (or run spec 49 with `DESIGN_COMPARE_DIR` set) and compare each changed screen with its board.
5. A board change made at the owner's request goes into `docs/design/boards/` (export at 390 by 902) in the same PR as the code that follows it.
