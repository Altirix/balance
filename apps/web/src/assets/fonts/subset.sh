#!/usr/bin/env bash
# Makes the self-hosted web fonts in this folder. Run it from this folder after a version change.
# Needs: curl, unzip, sha256sum, npm, and Python with fonttools, brotli and opentype-feature-freezer
# (pip install fonttools brotli opentype-feature-freezer).
#
# Sources, both SIL Open Font License 1.1 (OFL-MapleMono.txt, OFL-Inter.txt):
#   Maple Mono v7.9: upright 400, 500, 700 and italic 400, 500. The release zip
#   MapleMono-Woff2.zip of github.com/subframe7536/maple-font, pinned by SHA-256 below. Its
#   licence has no Reserved Font Name, so the changed files keep the family name "Maple Mono".
#   The features in maple-features.txt are frozen in first (each line says why), the same list as
#   the Altirix site.
#   Inter 400, 500, 600: npm inter-ui@4.1.1 (web/Inter-*.woff2).
#
# Kept: Basic Latin, Latin-1, Latin Extended-A, Romanian comma letters, general punctuation,
# currency signs (euro included), arrows, the minus sign U+2212, a few maths signs, the ▾ ▴ carets
# and the ✓ ✗ marks (Inter has no carets: --font-sans backs it with Maple Mono). Other
# scripts fall back to the system fonts (see --font-sans and --font-mono in styles/tokens.css).
# Maple Mono keeps no ligatures (calt, liga): amounts and codes show the characters as typed.
set -euo pipefail

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
maple_url='https://github.com/subframe7536/maple-font/releases/download/v7.9/MapleMono-Woff2.zip'
maple_sha256='5e38e83b007e7157c253c3f57c0a6f80415378f4859d43eb3cf4b1d858001681'
curl -fsSL -o "$work/maple.zip" "$maple_url"
echo "$maple_sha256  $work/maple.zip" | sha256sum -c --quiet
unzip -q "$work/maple.zip" -d "$work/maple"
features="$(sed 's/#.*//' maple-features.txt | tr -s ' \n' ',' | sed 's/^,//; s/,$//')"
(cd "$work" && npm pack --silent inter-ui@4.1.1 >/dev/null)
for f in "$work"/*.tgz; do tar xzf "$f" -C "$work" && mv "$work/package" "${f%.tgz}"; done

unicodes='U+0020-007E,U+00A0-017F,U+0218-021B,U+02C6-02C7,U+02D8-02DD,U+2000-206F,U+20A0-20C0,'\
'U+2116,U+2122,U+2190-2195,U+21A9-21AA,U+2212,U+2215,U+2248,U+2260,U+2264-2265,U+25B4,U+25BE,U+2713,U+2717,U+FFFD'

for pair in 400:Regular 500:Medium 700:Bold 400-italic:Italic 500-italic:MediumItalic; do
  src="$work/maple/MapleMono-${pair#*:}"
  python3 -c 'import sys; from fontTools.ttLib import TTFont
f = TTFont(sys.argv[1]); f.flavor = None; f.save(sys.argv[2])' "$src.ttf.woff2" "$src.ttf"
  pyftfeatfreeze --features="$features" "$src.ttf" "$src-frozen.ttf"
  pyftsubset "$src-frozen.ttf" --unicodes="$unicodes" \
    --layout-features='kern,ccmp,locl,mark,mkmk,tnum,case' --flavor=woff2 \
    --output-file="maple-mono-${pair%%:*}.woff2"
done

inter="$work/inter-ui-4.1.1/web"
for pair in 400:Regular 500:Medium 600:SemiBold; do
  pyftsubset "$inter/Inter-${pair#*:}.woff2" --unicodes="$unicodes" \
    --layout-features+='tnum,case' --flavor=woff2 --output-file="inter-${pair%%:*}.woff2"
done
