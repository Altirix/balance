# Board fonts

`pnpm design:boards` starts Chromium with `FONTCONFIG_FILE` pointing at `fonts.conf` here, so the
boards are drawn with these fonts and no others, the same on every machine (see
`tools/ci/src/design-review/boards.ts`).

| File | From | Licence |
| --- | --- | --- |
| `Inter-{Regular,Medium,SemiBold,Bold}.otf` | Inter 4.0 | `OFL-Inter.txt` (SIL OFL 1.1) |
| `LiberationSans-{Regular,Bold}.ttf` | Liberation Sans 2 (stands in for Arial) | `COPYRIGHT-LiberationSans.txt` (SIL OFL 1.1) |
| `DejaVuSans.ttf`, `DejaVuSansMono.ttf` | DejaVu | `COPYRIGHT-DejaVu.txt` (Bitstream Vera, free) |

Each is cut to the characters the boards use (Latin, punctuation, currency, arrows, ✓ and ▾):

```bash
pyftsubset Inter-Regular.otf --layout-features='*' --output-file=Inter-Regular.otf \
  --unicodes='U+0020-007E,U+00A0-017F,U+2010-2027,U+202F,U+2030-203A,U+20AC,U+2190-2193,U+2212,U+2248,U+25B4-25BF,U+2713,U+2715,U+2717'
```

A board with a character outside that list falls back to nothing, so add it to the list and cut the
fonts again.
