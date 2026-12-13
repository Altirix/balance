#!/usr/bin/env bash
# Makes the self-hosted web fonts in this folder. Run it from this folder after a version change.
# Needs: curl, unzip, sha256sum, npm, and Python with fonttools and brotli
# (pip install fonttools brotli).
#
# Sources, both SIL Open Font License 1.1 (OFL-MapleMono.txt, OFL-Inter.txt):
#   Maple Mono Normal v7.9, 400, 500, 700, upright only: the release zip
#   MapleMonoNormal-Woff2.zip of github.com/subframe7536/maple-font, pinned by SHA-256 below.
#   "Normal" has the conventional letter forms frozen in (a plain @ and &, among others).
#   Never add the italic: its cursive letters are not used in Balance.
#   Inter 400, 500, 600: npm inter-ui@4.1.1 (web/Inter-*.woff2).
#
# Kept: Basic Latin, Latin-1, Latin Extended-A, Romanian comma letters, general punctuation,
# currency signs (euro included), arrows, the minus sign U+2212 and a few maths signs. Other
# scripts fall back to the system fonts (see --font-sans and --font-mono in styles/tokens.css).
# Maple Mono Normal keeps no ligatures (calt, liga): amounts and codes show the characters as typed.
set -euo pipefail

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
maple_url='https://github.com/subframe7536/maple-font/releases/download/v7.9/MapleMonoNormal-Woff2.zip'
maple_sha256='3197324b7e25d6bc3e77dc0d5978f19a6d649a3b2f4cb8308ac3c60cb911e43c'
curl -fsSL -o "$work/maple.zip" "$maple_url"
echo "$maple_sha256  $work/maple.zip" | sha256sum -c --quiet
unzip -q "$work/maple.zip" -d "$work/maple"
(cd "$work" && npm pack --silent inter-ui@4.1.1 >/dev/null)
for f in "$work"/*.tgz; do tar xzf "$f" -C "$work" && mv "$work/package" "${f%.tgz}"; done

unicodes='U+0020-007E,U+00A0-017F,U+0218-021B,U+02C6-02C7,U+02D8-02DD,U+2000-206F,U+20A0-20C0,'\
'U+2116,U+2122,U+2190-2195,U+21A9-21AA,U+2212,U+2215,U+2248,U+2260,U+2264-2265,U+FFFD'

for pair in 400:Regular 500:Medium 700:Bold; do
  w="${pair%%:*}"
  pyftsubset "$work/maple/MapleMonoNormal-${pair#*:}.ttf.woff2" --unicodes="$unicodes" \
    --layout-features='kern,ccmp,locl,mark,mkmk,tnum,case' --flavor=woff2 \
    --output-file="maple-mono-$w.woff2"
done

inter="$work/inter-ui-4.1.1/web"
for pair in 400:Regular 500:Medium 600:SemiBold; do
  pyftsubset "$inter/Inter-${pair#*:}.woff2" --unicodes="$unicodes" \
    --layout-features+='tnum,case' --flavor=woff2 --output-file="inter-${pair%%:*}.woff2"
done
