<!--
Release notes template. Copy this file to docs/releases/<version>.md (for example 0.3.md for
the tag v0.3), fill it in, and delete every comment and any section with nothing to say.

How to write them:
- Describe only what this release adds or changes since the last one, by reading the merged
  pull requests since the previous tag.
- Write for the people who use Balance and the people who run a server, not for developers.
  Say what they can now do, not how the code does it.
- Short plain sentences, one change per bullet. No pull request numbers here: the Release
  workflow adds GitHub's "What's Changed" list of merged pull requests and the "Full Changelog"
  link after these notes (gh release create --generate-notes).
- For a release published by hand, add that list yourself:
    { cat docs/releases/<version>.md; echo; gh api -X POST repos/Altirix/balance/releases/generate-notes -f tag_name=<tag> --jq .body; } > /tmp/notes.md
    gh release edit <tag> --repo Altirix/balance --notes-file /tmp/notes.md
- Keep the section order below so every release reads the same way.
-->

# Balance <version>

<!--
Two or three sentences: what this release is about. For the first release, say what Balance is.
For later releases, also say whether groups from the last release keep working, and whether a
server update needs anything beyond the migrate step.
-->

## <Area>

<!--
One section per area that changed, most visible first. Areas used so far: A new look, Groups and
privacy, Splitting, Receipts, Settling up, Money and groups, Household and travel,
Offline, sync and history, Import and export. Reuse a name when it fits.
-->

- <What a person can now do.>

## Running a server

<!-- What changes for whoever self-hosts: images, config files, env settings, Postgres version, upgrade steps. Point to deploy/README.md for the details. -->

- <Change, with the file or setting it touches.>

## Under the hood

<!-- Speed, size, code and check changes that a person notices or that build trust. Skip internal detail. -->

- <Change.>

## Fixed

<!-- Bugs fixed since the last release, as the person saw them. -->

- <What was wrong, and that it now works.>

## Known gaps

<!-- Anything not yet tried, not yet working, or limited, said plainly. -->

- <Gap.>

## Licence

Balance is released under the [PolyForm Noncommercial License 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0/). You may use, change and share it for any noncommercial purpose.
