# Shared parts

<!-- Written by `pnpm design:parts` from docs/design/parts.json and the component sources. Do not edit by hand. -->

The modules every screen is built from, as they are in the app: what each is, where it lives, its props,
where screens use it, its spacing, and the screens that still copy it. The design canvas has the same parts
on its page "Shared parts" (one board per part), and that page is the reference: change a part there first,
then here. Pictures come from the parts gallery (`apps/web/parts.html`, run `pnpm --filter @balance/web dev`
and open `/parts.html`), which draws each part with the real components and CSS.

New screen work uses these parts. `pnpm style:check` fails when a screen stylesheet restyles a part or adds
its own chip, pill, tabs, avatar, notice or footer; the known ones are the follow-ups below
(34 now). Screens: [Board vs app](README.md).

- [Card and section label](#part-card) · 4 follow-ups
- [Text rows](#part-rows) · 1 follow-up
- [Icon rows](#part-nav-rows)
- [Tabs and Segments](#part-tabs) · 2 follow-ups
- [Buttons](#part-buttons) · 2 follow-ups
- [Transfer card](#part-transfers)
- [Icon card](#part-icon-card)
- [Chips](#part-chips) · 2 follow-ups
- [Member avatars and category tiles](#part-avatars) · 5 follow-ups
- [Text field](#part-fields) · 1 follow-up
- [Field with hint and error](#part-field-block) · 1 follow-up
- [Amount field and amount hero](#part-amounts) · 2 follow-ups
- [Copy pill](#part-pills)
- [Notices and errors](#part-notices) · 4 follow-ups
- [Empty state](#part-empty) · 1 follow-up
- [Screen header](#part-header) · 1 follow-up
- [Day head and day gap](#part-day-list) · 1 follow-up
- [Sticky form footer](#part-footer) · 3 follow-ups
- [Bottom sheet](#part-sheet) · 4 follow-ups
- [Sheet button row](#part-sheet-actions)
- [Dropdown](#part-dropdown)
- [Progress bar](#part-progress)
- [Code card](#part-code-card)

## Card and section label

<a id="part-card"></a>

A section's name in mono caps above a rounded card. The card holds rows, a muted empty line, or a screen's own content. Labels sit outside (above) cards, never inside.

Canvas board: **PartCard** (page "Shared parts"). Classes: `.card-section`, `.section-label`, `.split-card`, `.empty-line`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/card.light.webp" width="300" alt="Card and section label, light"></td><td><img src="parts/card.dark.webp" width="300" alt="Card and section label, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Card | padding 8px 16px · border-radius 20px · border-width 1px |
| Label | font-size 12px · letter-spacing 0.96px · margin-bottom 0px |
| Empty line | font-size 14px · padding 12px 0px |

### `Card`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 43 files: components (4), screens/account (4), screens/balances (5), screens/categories, screens/create-group, screens/expenses (7), screens/export (2), screens/import (5), screens/members (2), screens/presets (3), screens/recurring (3), screens/scan (3), screens/security, screens/settings, screens/summary.

| Prop | Type | |
| --- | --- | --- |
| `id` | `string` | Id of the title, for `aria-labelledby` of the card and of controls inside it. |
| `title` | `ReactNode` |  |
| `count?` | `ReactNode` | The muted part after the title: "· 3 people". |
| `action?` | `ReactNode` | Something at the right end of the name's line, such as "Preset ▾". |
| `className?` | `string` |  |
| `children` | `ReactNode` |  |

### `SectionLabel`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 8 files: screens/attachments, screens/balances, screens/categories (4), screens/expenses (2).

| Prop | Type | |
| --- | --- | --- |
| `id?` | `string` |  |
| `action?` | `ReactNode` |  |
| `children` | `ReactNode` |  |

### `RowGroup`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 4 files: screens/account (2), screens/export, screens/settings.

| Prop | Type | |
| --- | --- | --- |
| `id` | `string` |  |
| `heading` | `string` |  |
| `children` | `ReactNode` |  |

**Variants** (part of the design):

- `styles/components.css` `.split-card`: An empty line as the first child keeps the card padding.
- `styles/scan-desk.css` `.card-section`: Desktop scan: card label lines share one height so the three columns' cards start level.
- `styles/scan-desk.css` `.section-label`: Same: every label line as tall as one with an action.

**Follow-ups:** screens that copy or restyle this part instead of using it.

- [ ] `styles/expenses.css` `.expense-empty`: Own empty line: use .empty-line.
- [ ] `styles/summary.css` `.split-card`: Summary cards change the card padding.
- [ ] `styles/items-view.css` `.card-section`: Items view changes the gap between cards.
- [ ] `styles/item-sheet.css` `.split-card`: Preset row in the item sheet drops the card look.

## Text rows

<a id="part-rows"></a>

Label on the left, value or control on the right, an optional muted second line. Rows in a text card are divided by a line; there is no line above the first row. AddRow is an action as a row: a round tile, then the words.

Canvas board: **PartRows** (page "Shared parts"). Classes: `.split-line`, `.open-row`, `.link-row`, `.pick-row`, `.add-row`, `.switch`, `.stepper`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/rows.light.webp" width="300" alt="Text rows, light"></td><td><img src="parts/rows.dark.webp" width="300" alt="Text rows, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Row | min-height 46px · padding 0px · gap 12px |
| Row label | font-size 15px · line-height 22.5px |
| Second line | font-size 12px · color rgb(102, 100, 110) |
| AddRow | min-height 0px · gap 12px · padding 0px |
| AddRow tile | width 28px · height 28px · border-radius 50% |

### `Rows`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 37 files: components, screens/account (4), screens/balances (2), screens/categories (2), screens/create-group, screens/expenses (6), screens/export (2), screens/import (5), screens/members (3), screens/pay, screens/presets (2), screens/recurring (3), screens/scan (3), screens/security, screens/settings.

| Prop | Type | |
| --- | --- | --- |
| `label?` | `string` |  |
| `children` | `ReactNode` |  |

### `Row`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 21 files: components, screens/account (3), screens/balances, screens/expenses (5), screens/export, screens/import (3), screens/members (2), screens/recurring (3), screens/scan (2).

| Prop | Type | |
| --- | --- | --- |
| `Icon?` | `ComponentType<{ className?: string }>` | A mark before the label, as on More rows (a passkey's device). |
| `lead?` | `ReactNode` | A mark of its own in place of the icon, such as a member's avatar. |
| `label` | `ReactNode` |  |
| `sub?` | `ReactNode` |  |
| `className?` | `string` |  |
| `children?` | `ReactNode` |  |

### `OpenRow`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 4 files: screens/import, screens/members, screens/pay, screens/scan.

| Prop | Type | |
| --- | --- | --- |
| `label` | `ReactNode` |  |
| `sub?` | `ReactNode` |  |
| `to?` | `string` | A link to this path; without it the row is a button. |
| `onClick?` | `() => void` |  |
| `disabled?` | `boolean` |  |
| `aside?` | `ReactNode` | Shown before the ›, such as small pictures. |

### `LinkRow`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 2 files: screens/presets, screens/recurring.

| Prop | Type | |
| --- | --- | --- |
| `to` | `string` |  |
| `label` | `ReactNode` |  |
| `sub?` | `ReactNode` |  |
| `value?` | `ReactNode` | The value on the right, before the ›. |
| `name?` | `string` | The link's name when the visible words are not enough ("Edit Rent"). |

### `SelectRow`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 6 files: screens/create-group, screens/expenses, screens/export, screens/import (3).

| Prop | Type | |
| --- | --- | --- |
| `id` | `string` |  |
| `label` | `ReactNode` |  |
| `sub?` | `ReactNode` |  |
| `value` | `T` |  |
| `options` | `readonly T[]` |  |
| `groups?` | `readonly { label: string; options: readonly T[] }[]` | The options under headings ("Common currencies", "All currencies") instead of `options`. |
| `name` | `(option: T) => string` | The words of each option; the chosen one shows on the right with a ▾. |
| `selectLabel?` | `string` | The select's own name when the visible label is not enough ("Match for Ana"). |
| `optionDisabled?` | `(option: T) => boolean` |  |
| `invalid?` | `boolean` |  |
| `disabled?` | `boolean` |  |
| `onChange` | `(option: T) => void` |  |

### `FileRow`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 3 files: screens/expenses, screens/export, screens/import.

| Prop | Type | |
| --- | --- | --- |
| `id` | `string` |  |
| `label` | `ReactNode` |  |
| `sub?` | `ReactNode` |  |
| `value` | `string` | The chosen file's name, or "Choose a CSV" before one is picked. |
| `accept` | `string` |  |
| `disabled?` | `boolean` |  |
| `onFile` | `(file: File) => void` |  |

### `SwitchRow`

[components/form/fields.tsx](../../apps/web/src/components/form/fields.tsx). 3 files: screens/import, screens/recurring, screens/scan.

| Prop | Type | |
| --- | --- | --- |
| `id` | `string` |  |
| `label` | `string` |  |
| `sub?` | `string` |  |
| `checked` | `boolean` |  |
| `onChange` | `(checked: boolean) => void` |  |

### `AddRow`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 16 files: screens/account, screens/categories, screens/create-group, screens/expenses (4), screens/members (3), screens/presets (2), screens/recurring (2), screens/scan (2).

| Prop | Type | |
| --- | --- | --- |
| `label` | `ReactNode` |  |
| `Icon?` | `ComponentType<{ className?: string }>` | The mark in the round tile; + by default. |
| `disabled?` | `boolean` |  |
| `danger?` | `boolean` | A red row for Delete; it opens the confirm sheet. |
| `name?` | `string` | The name when the visible words are not enough ("Delete Rent"). |
| `ref?` | `Ref<HTMLButtonElement>` | The button, for focus to come back to when a sheet it opened closes. |
| `onClick` | `() => void` |  |

### `BalanceRow`

[components/BalanceRow.tsx](../../apps/web/src/components/BalanceRow.tsx). 1 files: screens/balances.

| Prop | Type | |
| --- | --- | --- |
| `memberId` | `string` | The member the row opens. |
| `name` | `string` | The member's name, for the avatar's initial. |
| `tone` | `number` | The member's tone (join order). |
| `label` | `string` | The name as shown, such as "Ana (you)". |
| `state?` | `string` | The state in words ("owes"); none in a new group. |
| `amount` | `string` | The signed amount, red when the member owes, green when owed. |
| `direction` | `Direction` | Colours the amount; also `data-direction` on the link. |

**Follow-ups:** screens that copy or restyle this part instead of using it.

- [ ] `styles/item-sheet.css` `.split-line`: Item sheet rows restyle the row label.

## Icon rows

<a id="part-nav-rows"></a>

More-style rows: a line icon, the label and second line, a value, then › or another end mark. Cards of icon rows have no dividers. NavRow opens a screen, ActionRow does something here, InfoRow only shows, PickRow chooses, FieldRow (Card.tsx) holds a control.

Canvas board: **PartIconRows** (page "Shared parts"). Classes: `.more__row`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/nav-rows.light.webp" width="300" alt="Icon rows, light"></td><td><img src="parts/nav-rows.dark.webp" width="300" alt="Icon rows, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Icon row | min-height 54px · padding 0px 8px · gap 12px |
| Icon | width 19px · height 19px · color rgb(107, 90, 158) |

### `NavRow`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 3 files: screens/export, screens/members, screens/settings.

| Prop | Type | |
| --- | --- | --- |
| `label` | `ReactNode` |  |
| `sub?` | `ReactNode` |  |
| `value?` | `ReactNode` | A short value before the end mark, such as "GBP" or "None". |
| `Icon?` | `ComponentType<{ className?: string }> \| null` | The mark on the left; without it an empty slot keeps the text in line with the rows above. null: no slot, for a card whose rows have no marks at all. |
| `tile?` | `'primary' \| 'plain'` | The icon in a 40px round tile, for a short list of ways to start something (board ScanReceipt): `primary` fills it with the accent, for the way most people take. |
| `lead?` | `ReactNode` | A mark of its own in place of the icon, such as a member's avatar (board Members). |
| `to` | `string` |  |
| `disabled?` | `boolean` | Shown muted and not a link, such as Open the summary while the period runs backwards. |
| `danger?` | `boolean` | Red: opens a step that removes something, such as Delete group. |

### `ActionRow`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 10 files: screens/account (4), screens/export, screens/members (2), screens/pay, screens/scan, screens/settings.

| Prop | Type | |
| --- | --- | --- |
| `label` | `ReactNode` |  |
| `sub?` | `ReactNode` |  |
| `value?` | `ReactNode` | A short value before the end mark, such as "GBP" or "None". |
| `Icon?` | `ComponentType<{ className?: string }> \| null` | The mark on the left; without it an empty slot keeps the text in line with the rows above. null: no slot, for a card whose rows have no marks at all. |
| `tile?` | `'primary' \| 'plain'` | The icon in a 40px round tile, for a short list of ways to start something (board ScanReceipt): `primary` fills it with the accent, for the way most people take. |
| `lead?` | `ReactNode` | A mark of its own in place of the icon, such as a member's avatar (board Members). |
| `End?` | `ComponentType<{ className?: string }> \| null` | The mark on the right: › by default, a download arrow for a file, none for a step done here. |
| `danger?` | `boolean` | Red: a step that removes something, such as Delete account. |
| `disabled?` | `boolean` |  |
| `name?` | `string` | The button's name when the label alone does not say what it does; the sub line describes it. |
| `onClick` | `() => void` |  |

### `InfoRow`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 2 files: screens/export, screens/settings.

| Prop | Type | |
| --- | --- | --- |
| `label` | `ReactNode` |  |
| `sub?` | `ReactNode` |  |
| `value?` | `ReactNode` | A short value before the end mark, such as "GBP" or "None". |
| `Icon?` | `ComponentType<{ className?: string }> \| null` | The mark on the left; without it an empty slot keeps the text in line with the rows above. null: no slot, for a card whose rows have no marks at all. |
| `tile?` | `'primary' \| 'plain'` | The icon in a 40px round tile, for a short list of ways to start something (board ScanReceipt): `primary` fills it with the accent, for the way most people take. |
| `lead?` | `ReactNode` | A mark of its own in place of the icon, such as a member's avatar (board Members). |

### `PickRow`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 1 files: screens/export.

| Prop | Type | |
| --- | --- | --- |
| `id` | `string` |  |
| `label` | `ReactNode` |  |
| `sub?` | `ReactNode` |  |
| `value` | `T` |  |
| `options` | `readonly T[]` |  |
| `groups?` | `readonly { label: string; options: readonly T[] }[]` | The options under headings ("Common currencies", "All currencies") instead of `options`. |
| `name` | `(option: T) => string` | The words of each option; the chosen one shows on the right with a ▾. |
| `selectLabel?` | `string` | The select's own name when the visible label is not enough ("Match for Ana"). |
| `optionDisabled?` | `(option: T) => boolean` |  |
| `invalid?` | `boolean` |  |
| `disabled?` | `boolean` |  |
| `onChange` | `(option: T) => void` |  |

**Variants** (part of the design):

- `styles/split-card.css` `.more`: An icon row inside a text row list keeps the text row inset.

## Tabs and Segments

<a id="part-tabs"></a>

One segmented row: a grey track, the chosen option a raised white pill. Tabs switch a panel under them (Equal / Shares / Exact / Items, Repeats every). Segments are the same row for a choice with no panel (period, All / Some items, scan readers), single or several on.

Canvas board: **PartTabs** (page "Shared parts"). Classes: `.split-card__methods`, `.segments--scroll`, `.period-control`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/tabs.light.webp" width="300" alt="Tabs and Segments, light"></td><td><img src="parts/tabs.dark.webp" width="300" alt="Tabs and Segments, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Track | padding 4px · border-radius 999px · background-color rgb(245, 244, 241) |
| Option | min-height auto · font-size 12px · border-radius 16px |

### `Tabs`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 4 files: components, screens/expenses, screens/recurring (2).

| Prop | Type | |
| --- | --- | --- |
| `label` | `string` |  |
| `options` | `readonly T[]` |  |
| `value` | `T` |  |
| `name` | `(option: T) => string` |  |
| `tabId` | `(option: T) => string` |  |
| `focusable?` | `T` | The tab that takes focus on Tab: the chosen one by default. |
| `controls` | `string` |  |
| `onChange` | `(option: T) => void` |  |

### `Segments`

[components/Segments.tsx](../../apps/web/src/components/Segments.tsx). 4 files: components, screens/expenses, screens/receipt-pictures, screens/scan.

| Prop | Type | |
| --- | --- | --- |
| `label` | `string` |  |
| `options` | `readonly T[]` |  |
| `value` | `T \| readonly T[]` | The chosen option, or every option that is on when several can be. |
| `name` | `(option: T) => string` |  |
| `disabled?` | `(option: T) => boolean` |  |
| `scroll?` | `boolean` | Lets a long row (five periods) scroll sideways instead of squeezing. |
| `className?` | `string` | A class for where the screen places the row, such as `period-control`. |
| `onChange` | `(option: T) => void` |  |

### `PeriodControl`

[components/PeriodControl.tsx](../../apps/web/src/components/PeriodControl.tsx). 1 files: screens/summary.

| Prop | Type | |
| --- | --- | --- |
| `value` | `RangeKey \| null` | The chosen period; null when none is (a month opened from By month). |
| `label` | `string` |  |
| `onChange` | `(key: RangeKey) => void` |  |
| `keys` | `readonly RangeKey[]` |  |

**Follow-ups:** screens that copy or restyle this part instead of using it.

- [ ] `styles/activity.css` `.activity-pills`: Activity filter (All / Mine / Edits) is its own pill row: use Segments.
- [ ] `styles/activity.css` `.activity-pill`: Same row: one Segments option each.

## Buttons

<a id="part-buttons"></a>

Pills. Primary is the accent fill, secondary a grey fill with no frame, danger the error fill, ghost words only. Block buttons fill the width (form footers). Icon buttons are 44px round, framed in headers. Disabled is the same look at 45% opacity.

Canvas board: **PartButtons** (page "Shared parts"). Classes: `.button`, `.icon-button`, `.header-add`, `.card-button`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/buttons.light.webp" width="300" alt="Buttons, light"></td><td><img src="parts/buttons.dark.webp" width="300" alt="Buttons, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Button | min-height 52px · padding 8px 22px · border-radius 999px · font-size 15px |
| Icon button | width 44px · height 44px |
| Focus ring | outline-width 3px · outline-offset 0px · outline-color rgb(255, 255, 255) |

### `MainActions`

[components/MainActions.tsx](../../apps/web/src/components/MainActions.tsx). 1 files: screens/balances.

| Prop | Type | |
| --- | --- | --- |
| `grow` | `boolean` | The first action fills the row (the phone's one big action). |
| `children` | `ReactNode` | `.button` links. |

**Variants** (part of the design):

- `styles/forms.css` `.button`: button-row and the actions of a notice lay buttons out.
- `styles/photos-sheet.css` `.card-button`: Photo viewer actions in one row.
- `styles/scan-desk.css` `.button`: Desktop scan footer: Use these items takes half the bar.

**Follow-ups:** screens that copy or restyle this part instead of using it.

- [ ] `styles/expenses.css` `.button`: Restyles .button for detail delete and the list: use button--danger / button--ghost.
- [ ] `styles/receipt.css` `.button`: Shares button in an Assign items row restyles .button.

## Transfer card

<a id="part-transfers"></a>

The soft accent card of transfers: a mono head line (the title in the accent, the muted total, an optional link such as Settle up ›), my transfers as rows with a round button (an accent chevron to pay, a quiet tick to receive), the others' as muted lines. Styled by Tailwind classes in the component, no stylesheet.

Canvas board: **Main** (page "Shared parts"). Classes: .

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><em>No picture yet: run pnpm design:parts</em></td><td><em>No picture yet: run pnpm design:parts</em></td></tr></table>

### `TransferCard`

[components/TransferCard.tsx](../../apps/web/src/components/TransferCard.tsx). 2 files: screens/balances (2).

| Prop | Type | |
| --- | --- | --- |
| `label` | `string` | The card's accessible name. |
| `title` | `ReactNode` | "You pay 2", in the accent. |
| `total?` | `ReactNode` | The muted sum after the title. |
| `action?` | `{ to: string; text: string }` | A link at the end of the head line, such as Settle up ›. |
| `className?` | `string` | Layout glue from the screen (a margin). |
| `children` | `ReactNode` |  |

### `TransferRow`

[components/TransferCard.tsx](../../apps/web/src/components/TransferCard.tsx). 2 files: screens/balances (2).

| Prop | Type | |
| --- | --- | --- |
| `x` | `Transfer` |  |
| `view` | `BalanceView` |  |
| `meId` | `string` |  |
| `to` | `string` | Where the row opens: Settle up or Pay, with the transfer filled in. |
| `state?` | `unknown` |  |

### `OtherTransfer`

[components/TransferCard.tsx](../../apps/web/src/components/TransferCard.tsx). 2 files: screens/balances (2).

| Prop | Type | |
| --- | --- | --- |
| `text` | `string` |  |
| `to` | `string` |  |
| `state?` | `unknown` |  |

### `RoundGo`

[components/TransferCard.tsx](../../apps/web/src/components/TransferCard.tsx). 1 files: screens/balances.

| Prop | Type | |
| --- | --- | --- |
| `kind` | `'pay' \| 'receive'` |  |
| `big?` | `boolean` |  |

## Icon card

<a id="part-icon-card"></a>

A surface card with a round accent icon, a title and a muted line, for a state with nothing to list (Nothing to settle, Invite the others), with an optional pill that copies a long value. Styled by Tailwind classes in the component, no stylesheet.

Canvas board: **Settled** (page "Shared parts"). Classes: .

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><em>No picture yet: run pnpm design:parts</em></td><td><em>No picture yet: run pnpm design:parts</em></td></tr></table>

### `IconCard`

[components/IconCard.tsx](../../apps/web/src/components/IconCard.tsx). 1 files: screens/balances.

| Prop | Type | |
| --- | --- | --- |
| `id` | `string` | Id of the title, for the card's `aria-labelledby`. |
| `Icon` | `ComponentType<{ className?: string }>` |  |
| `title` | `string` |  |
| `text` | `ReactNode` | The muted line under the title. |
| `status?` | `boolean` | The card is news to announce, such as "Nothing to settle". |
| `note?` | `string` | A muted status line at the end, empty (and no gap) until there is something to say. |
| `children?` | `ReactNode` |  |

### `CopyPill`

[components/IconCard.tsx](../../apps/web/src/components/IconCard.tsx). 1 files: screens/balances.

| Prop | Type | |
| --- | --- | --- |
| `text` | `string` |  |
| `label` | `string` |  |
| `onClick` | `() => void` |  |

## Chips

<a id="part-chips"></a>

Small pills that add or pick one thing. The member chip (MemberChip: avatar, then the name) is the one look for a person: choosing who in Assign items, and adding people to a split, the payers or an item, with Everyone (their avatars overlapping) and the dashed All N members. The cat-chip picks a category or a day; the search filter chip is its own.

Canvas board: **PartChips** (page "Shared parts"). Classes: `.cat-chip`, `.cat-chips`, `.chip`, `.member-chip`, `.search-chip`, `.search-add`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/chips.light.webp" width="300" alt="Chips, light"></td><td><img src="parts/chips.dark.webp" width="300" alt="Chips, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Chip | min-height auto · padding 0px 16px 0px 12px · font-size 13px |
| Member chip | min-height 44px · padding 0px 16px 0px 5px · font-size 14px |
| Search chip | min-height auto · padding 0px 4px 0px 0px · font-size 13px |

### `MemberChip`

[components/MemberChip.tsx](../../apps/web/src/components/MemberChip.tsx). 4 files: components, screens/expenses (2), screens/receipt-assign.

| Prop | Type | |
| --- | --- | --- |
| `name` | `string` |  |
| `tone` | `number` | Position of the member in join order: picks the avatar tone. |
| `text?` | `string` | The words on the chip; the member's name when left out (for example "You"). |

**Follow-ups:** screens that copy or restyle this part instead of using it.

- [ ] `styles/scan-flags.css` `.flag-pills`: Scan flag pills are a fourth chip look: use the shared chip.
- [ ] `styles/scan-flags.css` `.flag-pill`: Same.

## Member avatars and category tiles

<a id="part-avatars"></a>

A member's initial on one of four tones (picked by join order, so a member keeps one colour), and a category's line icon on a round tile in its tone. The row size (32px) starts a list row or chip: Balances, Payments, Members, expense shares, Assign items; the mini size (24px) marks who has a receipt line. Both are decorative: the name is always written beside them.

Canvas board: **PartAvatars** (page "Shared parts"). Classes: `.member-avatar`, `.cat-tile`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/avatars.light.webp" width="300" alt="Member avatars and category tiles, light"></td><td><img src="parts/avatars.dark.webp" width="300" alt="Member avatars and category tiles, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Avatar | width 40px · height 40px · font-size 15px |
| Avatar (row) | width 32px · height 32px · font-size 13px |
| Category tile (row) | width 36px · height 36px |

### `MemberAvatar`

[components/MemberAvatar.tsx](../../apps/web/src/components/MemberAvatar.tsx). 21 files: components (4), screens/activity, screens/balances (4), screens/expenses (5), screens/export, screens/members, screens/receipt-assign (3), screens/settings, screens/who-are-you.

| Prop | Type | |
| --- | --- | --- |
| `name` | `string` |  |
| `index` | `number` | Position of the member in join order: picks the tone, so a member keeps one colour. |
| `size?` | `'row' \| 'mini'` | `row`: the tile at the start of a list row or chip (Balances, Payments, Members, Assign items). `mini`: the overlapping marks of who has a receipt line. |
| `className?` | `string` |  |

### `CategoryTile`

[components/CategoryTile.tsx](../../apps/web/src/components/CategoryTile.tsx). 11 files: components (2), screens/activity, screens/categories (5), screens/expenses (2), screens/summary.

| Prop | Type | |
| --- | --- | --- |
| `visual` | `CategoryVisual` |  |
| `size?` | `TileSize` |  |

**Follow-ups:** screens that copy or restyle this part instead of using it.

- [ ] `styles/activity.css` `.member-avatar`: Avatar resized to 32px: give MemberAvatar a size prop (sm 32).
- [ ] `styles/balances.css` `.member-avatar`: Avatar resized to 56px on Member: MemberAvatar size lg.
- [ ] `styles/group-card.css` `.member-avatar`: Avatar resized to 34px: snap to sm 32.
- [ ] `styles/items-view.css` `.member-avatar`: Avatars resized to 32px and 22px: sizes sm and xs.
- [ ] `styles/settle-up.css` `.member-avatar`: Avatar resized to 48px: snap to lg.

## Text field

<a id="part-fields"></a>

Typed fields are rows of a card (16 Dec): the label on the left, the value typed in place on the right, a unit after it if any. Focus draws the row's line in the focus colour. Any other field you type a value into (amount heroes, Pay amount, split amounts, shares, rates, budget, item name) has one line under it, never a box or ring: a typed .input gets it, others add `typed-line` (18 Dec). An error turns only the input red, never the label: an empty field shows its ask in red where the value goes; a typed value that is wrong turns red and FieldProblems lists what is wrong in one red centred line under the card ("Tip: enter an amount like 12.50."), while the footer says "Fix the fields marked in red." The field with its label above a box is FieldBlock (its own part); new forms use FieldRow.

Canvas board: **PartFields** (page "Shared parts"). Classes: `.details-card`, `.input`, `.typed-line`, `.fieldset`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/fields.light.webp" width="300" alt="Text field, light"></td><td><img src="parts/fields.dark.webp" width="300" alt="Text field, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Row | min-height 46px · padding 0px |
| Problems line | font-size 12px · color rgb(179, 64, 44) |

### `FieldRow`

[components/FieldRow.tsx](../../apps/web/src/components/FieldRow.tsx). 6 files: components, screens/categories, screens/members (2), screens/security, screens/settings.

| Prop | Type | |
| --- | --- | --- |
| `id` | `string` |  |
| `label` | `ReactNode` |  |
| `unit?` | `string` | A unit after the value, such as a currency code or "%". |
| `error?` | `string \| null` | What is wrong (Shared parts, 16 Dec): only the input turns red, never the label. An empty field shows it as its placeholder; a typed value's error is listed by FieldProblems under the card, which this input points to. |
| `ask?` | `string` | The short ask an empty field shows in place of `error` ("Enter a description"). |

### `FieldProblems`

[components/FieldRow.tsx](../../apps/web/src/components/FieldRow.tsx). 11 files: components, screens/categories (2), screens/create-group, screens/expenses (3), screens/members, screens/presets, screens/recurring (2).

| Prop | Type | |
| --- | --- | --- |
| `problems` | `readonly FieldProblem[]` |  |

**Follow-ups:** screens that copy or restyle this part instead of using it.

- [ ] `styles/settle-up.css` `.input`: Settle pick restyles the select input.

## Field with hint and error

<a id="part-field-block"></a>

A label above its control, a muted hint under it, the error in red under the hint, and an optional warning after the field that the control points to (a name that looks like a member's). An empty field with an error asks in place, as FieldRow does. Forms outside a card use it: add a member, settle with others, a passkey's name.

Canvas board: **PartFieldBlock** (page "Shared parts"). Classes: `.field`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/field-block.light.webp" width="300" alt="Field with hint and error, light"></td><td><img src="parts/field-block.dark.webp" width="300" alt="Field with hint and error, dark"></td></tr></table>

### `FieldBlock`

[components/FieldBlock.tsx](../../apps/web/src/components/FieldBlock.tsx). 5 files: components, screens/account, screens/balances, screens/members, screens/presets.

| Prop | Type | |
| --- | --- | --- |
| `id` | `string` |  |
| `label` | `string` |  |
| `hint?` | `string \| null` |  |
| `error?` | `string \| null` |  |
| `ask?` | `{ value: string; text: string }` | The control's text and the short ask it shows in red as its placeholder when it is empty with an error ("Enter a name"); the error itself is then for screen readers only, as in FieldRow. |
| `notice?` | `{ id: string; text: ReactNode } \| null` | A warning under the field that the control points to, such as a name that looks like another. |
| `children` | `(aria: { 'aria-invalid': true \| undefined; 'aria-describedby': string \| undefined; placeholder?: string; }) => ReactNode` | The control, given its `aria-invalid` and `aria-describedby`, and the ask as its placeholder. |

**Follow-ups:** screens that copy or restyle this part instead of using it.

- [ ] `styles/settle-up.css` `.field`: Settle pick restyles field label and hint.

## Amount field and amount hero

<a id="part-amounts"></a>

Money typed in a form is a row of a card (FieldRow with the currency as its unit), with errors shown as for text (red value, FieldProblems line under the card). The hero of Add expense, Refund and Settle up is one size-40 mono amount (MoneyField hero). The amount hero shows a total: mono caps label, the amount at 40, a muted line. Owes is red, owed green; the sign and £ are a lighter tint.

Canvas board: **PartAmounts** (page "Shared parts"). Classes: `.money-field`, `.money-hero`, `.amount-hero`, `.amount-hero-text`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/amounts.light.webp" width="300" alt="Amount field and amount hero, light"></td><td><img src="parts/amounts.dark.webp" width="300" alt="Amount field and amount hero, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Hero amount | font-size 40px · line-height 48px |

### `MoneyField`

[components/form/fields.tsx](../../apps/web/src/components/form/fields.tsx). 6 files: screens/balances (2), screens/expenses (3), screens/recurring.

| Prop | Type | |
| --- | --- | --- |
| `label` | `string` |  |
| `value` | `string` |  |
| `onChange` | `(value: string) => void` |  |
| `unit` | `string` | Unit shown beside the number: a currency code or "%". Empty for none. |
| `hint?` | `string` |  |
| `error?` | `string \| null` |  |
| `id?` | `string` |  |
| `large?` | `boolean` |  |
| `hero?` | `boolean` | The big centred amount of New expense (board AddExpense): label as an eyebrow, no box. |
| `prefix?` | `string` |  |
| `placeholder?` | `string` |  |
| `hideLabel?` | `boolean` | Hide the visible label. The label stays for screen readers. |
| `disabled?` | `boolean` |  |
| `onFocus?` | `(input: HTMLInputElement) => void` |  |
| `onBlur?` | `() => void` |  |

### `AmountHero`

[components/AmountHero.tsx](../../apps/web/src/components/AmountHero.tsx). 5 files: screens/balances (2), screens/expenses (2), screens/summary.

| Prop | Type | |
| --- | --- | --- |
| `label` | `ReactNode` |  |
| `labelKind?` | `'caps' \| 'line' \| { title: string; big?: boolean }` | How the line above the amount reads: mono caps ("YOU OWE THE GROUP", the default), a plain line (Bill check), or the screen's title (Expense detail; Member: the name, `big`). |
| `tone?` | `'owes' \| 'owed' \| 'settled' \| 'deleted'` | Red for owes, green for owed, muted with the title struck through for a deleted item. |
| `sub?` | `ReactNode` | The muted line under the amount. |
| `children?` | `ReactNode` | The amount, usually `<Money />`; none while there is nothing to show yet. |

### `Money`

[components/AmountHero.tsx](../../apps/web/src/components/AmountHero.tsx). 5 files: screens/activity, screens/balances (2), screens/expenses, screens/summary.

| Prop | Type | |
| --- | --- | --- |
| `text` | `string` |  |

### `FieldRow`

[components/FieldRow.tsx](../../apps/web/src/components/FieldRow.tsx). 6 files: components, screens/categories, screens/members (2), screens/security, screens/settings.

| Prop | Type | |
| --- | --- | --- |
| `id` | `string` |  |
| `label` | `ReactNode` |  |
| `unit?` | `string` | A unit after the value, such as a currency code or "%". |
| `error?` | `string \| null` | What is wrong (Shared parts, 16 Dec): only the input turns red, never the label. An empty field shows it as its placeholder; a typed value's error is listed by FieldProblems under the card, which this input points to. |
| `ask?` | `string` | The short ask an empty field shows in place of `error` ("Enter a description"). |

### `GreetingHero`

[components/GreetingHero.tsx](../../apps/web/src/components/GreetingHero.tsx). 1 files: screens/balances.

| Prop | Type | |
| --- | --- | --- |
| `meta` | `string` | The mono caps line on top: people, currency, since when. |
| `greeting` | `string` | "Hi, ", before the name. |
| `name` | `string` | The member's name, in the accent. |
| `children` | `ReactNode` | The amount under the greeting, an `AmountHero`. |

**Variants** (part of the design):

- `styles/money-hero.css` `.money-field`: The typed hero amount shares AmountHero sizes (sweep 02b).
- `styles/money-hero.css` `.field`: The hero amount label is the AmountHero mono caps label.

**Follow-ups:** screens that copy or restyle this part instead of using it.

- [ ] `styles/settle-up.css` `.amount-hero`: Adds a hint line inside the hero: use AmountHero sub.
- [ ] `styles/balances.css` `.amount-field`: Pay and payment amount box ("£ 16.00 edit", AmountField): make it an Amount FieldRow in a card.

## Copy pill

<a id="part-pills"></a>

Text that copies itself when tapped (group link, IBAN): the whole pill is one button with the copy icon, a status line under it.

Canvas board: **PartCopyPill** (page "Shared parts"). Classes: `.link-pill`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/pills.light.webp" width="300" alt="Copy pill, light"></td><td><img src="parts/pills.dark.webp" width="300" alt="Copy pill, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Pill | min-height 48px · padding 5px 5px 5px 16px · border-radius 24px |

### `LinkPill`

[components/LinkPill.tsx](../../apps/web/src/components/LinkPill.tsx). 3 files: screens/create-group, screens/members, screens/security.

| Prop | Type | |
| --- | --- | --- |
| `link` | `string` |  |
| `label` | `string` | Visible label above the pill, such as "Group link". |
| `copyLabel` | `string` | Accessible name of the pill button, such as "Copy group link". |
| `copied` | `string` | Status text after a copy, such as "Link copied." |
| `copyFailed` | `string` | Status text when the clipboard refused, such as "Could not copy. ..." |
| `hint?` | `string` | Optional hint under the pill before any copy (a warning to keep the link private). |

## Notices and errors

<a id="part-notices"></a>

A notice line in the page: info, warning or error. FieldError is the red line under a field or a form. A short "done" message (added, saved, deleted, copied) is a Toast: a success notice fixed above the tab bar that leaves after 5 seconds and never moves the page (boards CategoriesDeleted, CategoryDetailYours). The header's sync pill and notice cards are on board HeaderNotices.

Canvas board: **PartNotices** (page "Shared parts"). Classes: `.notice`, `.toast-region`, `.toast`, `.field__error`, `.sync-pill`, `.sync-notices`, `.app-notices`, `.update-banner`, `.sync-pill-wrap`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/notices.light.webp" width="300" alt="Notices and errors, light"></td><td><img src="parts/notices.dark.webp" width="300" alt="Notices and errors, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Notice | padding 16px · border-radius 20px · font-size 15px |

### `Notice`

[components/Notice.tsx](../../apps/web/src/components/Notice.tsx). 43 files: components (4), screens/account (5), screens/attachments (2), screens/balances (2), screens/categories (3), screens/create-group (2), screens/expenses (4), screens/export, screens/import, screens/members (2), screens/pay, screens/presets (2), screens/receipt-assign (2), screens/recurring (2), screens/scan (8), screens/security (2).

| Prop | Type | |
| --- | --- | --- |
| `children?` | `ReactNode` |  |
| `tone?` | `'info' \| 'success' \| 'warning' \| 'error'` |  |
| `role?` | `'alert' \| 'status'` |  |
| `id?` | `string` |  |
| `className?` | `string` |  |

### `FieldError`

[components/Notice.tsx](../../apps/web/src/components/Notice.tsx). 17 files: features/retention, screens/balances, screens/expenses, screens/export (4), screens/import (6), screens/members, screens/pay, screens/settings, screens/who-are-you.

| Prop | Type | |
| --- | --- | --- |
| `children?` | `ReactNode` |  |
| `id?` | `string` |  |

### `Toast`

[components/Toast.tsx](../../apps/web/src/components/Toast.tsx). 6 files: screens/account, screens/categories (2), screens/members (2), screens/presets.

| Prop | Type | |
| --- | --- | --- |
| `message` | `string \| null` |  |
| `onDone` | `() => void` |  |

**Follow-ups:** screens that copy or restyle this part instead of using it.

- [ ] `styles/activity.css` `.activity-notice`: Own notice box: use Notice.
- [ ] `styles/receipt.css` `.receipt-home-notice`: Own notice box on the scan home: use Notice.
- [ ] `styles/conflict-notice.css` `.conflict-notice`: Conflict card has its own title/body/actions: build it as a Notice with actions.
- [ ] `styles/conflict-notice.css` `.notice`: Restyles the notice list inside the conflict box.

## Empty state

<a id="part-empty"></a>

A whole page with nothing to show: a tile, a title, one line, one secondary button. Inside a card use the muted empty line instead (Card). A page that stands for an event (Group deleted, Page not found) is a StatusPage: a grey icon tile or a code such as 404, the page heading, one line and one full-width primary button, left-aligned.

Canvas board: **PartEmpty** (page "Shared parts"). Classes: `.empty-state`, `.status-page`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/empty.light.webp" width="300" alt="Empty state, light"></td><td><img src="parts/empty.dark.webp" width="300" alt="Empty state, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Tile | width 64px · height 64px · border-radius 20px |

### `EmptyState`

[components/EmptyState.tsx](../../apps/web/src/components/EmptyState.tsx). 4 files: screens/activity, screens/expenses, screens/members, screens/summary.

| Prop | Type | |
| --- | --- | --- |
| `icon` | `ReactNode` | A line icon from components/icons, shown on a soft accent tile. |
| `title` | `string` |  |
| `text?` | `string` | One line under the title: what is missing or what is wrong. |
| `action?` | `ReactNode` | One action, drawn as a secondary button (sweep 03). |

### `StatusPage`

[components/StatusPage.tsx](../../apps/web/src/components/StatusPage.tsx). 2 files: screens/index.tsx, screens/settings.

| Prop | Type | |
| --- | --- | --- |
| `mark` | `{ icon: ReactNode } \| { code: string }` | A line icon from components/icons on a grey tile, or a short code such as "404". |
| `title` | `string` |  |
| `text` | `ReactNode` | One line under the title: what happened. |
| `action` | `ReactNode` | The way on: one full-width primary button. |
| `titleId?` | `string` |  |

**Follow-ups:** screens that copy or restyle this part instead of using it.

- [ ] `styles/settle-up.css` `.settled-hero`: "All settled" is its own tile + title: use EmptyState.

## Screen header

<a id="part-header"></a>

The screen's bar in the floating header pill: a framed back button, the title in Maple Mono, at most one action at the end (a framed + to add). On the five group tabs the back button goes to the previous screen (TabBack).

Canvas board: **PartHeader** (page "Shared parts"). Classes: `.screen-bar`, `.page-header`, `.app-header`, `.header-tabs`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/header.light.webp" width="300" alt="Screen header, light"></td><td><img src="parts/header.dark.webp" width="300" alt="Screen header, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Bar | min-height 0px · gap 12px · padding 0px |

### `PageHeader`

[components/PageHeader.tsx](../../apps/web/src/components/PageHeader.tsx). 44 files: components, screens/account, screens/activity (2), screens/balances (3), screens/categories (2), screens/create-group (2), screens/expenses (8), screens/export (4), screens/import, screens/join, screens/members (2), screens/pay, screens/presets (3), screens/receipt-assign, screens/recurring, screens/scan (8), screens/security, screens/settings, screens/who-are-you.

| Prop | Type | |
| --- | --- | --- |
| `title` | `ReactNode` |  |
| `titleId?` | `string` | Id of the h1, for `aria-labelledby` on the screen section. Default `screen-title`. |
| `backTo?` | `string` | The fixed parent of this screen. Omit it on a top-level screen: no back button. Back is "up" (features/navigation/up.ts): to the origin a link passed, else to this parent; it pops the history when the parent is the entry below, and replaces this entry otherwise. |
| `backState?` | `unknown` | Router state given to the parent when Back has to open it again (not a pop). |
| `onBack?` | `() => void` | For a view that is not a route: a back button that calls this instead of a link. |
| `backWithin?` | `boolean` | `onBack` goes to another step of this screen, not away from it: in a desktop panel it keeps the back arrow, as the panel stays open. |
| `tabBack?` | `boolean` | A top-level group tab: Back goes to the previous screen (`TabBack`). |
| `backLabel?` | `string` | Accessible name of the back button. Default "Back". |
| `action?` | `ReactNode` | Optional trailing control (a button or link). Wraps under the title at large text sizes. |
| `titleFocusable?` | `boolean` | Makes the h1 focusable by script (tabIndex -1) so a screen can move focus to it. |
| `titleRef?` | `Ref<HTMLHeadingElement>` |  |
| `plainTitle?` | `boolean` | The pill shows a kind ("Expense") and the screen draws its own h1 below (board ExpenseDetail): the pill title is then plain text, not a heading. |

### `TabBack`

[components/TabBack.tsx](../../apps/web/src/components/TabBack.tsx). 3 files: components, screens/balances, screens/summary.

### `ScreenBar`

[components/HeaderSlot.tsx](../../apps/web/src/components/HeaderSlot.tsx). 6 files: components (2), screens/balances, screens/landing, screens/summary, screens/who-are-you.

### `SyncPill`

[components/SyncPill.tsx](../../apps/web/src/components/SyncPill.tsx). 1 files: app.

### `HeaderButton`

[components/HeaderButton.tsx](../../apps/web/src/components/HeaderButton.tsx). 1 files: screens/balances.

| Prop | Type | |
| --- | --- | --- |
| `label` | `string` |  |
| `Icon` | `ComponentType<{ className?: string }>` |  |
| `onClick` | `() => void` |  |

**Variants** (part of the design):

- `styles/desktop.css` `.app-header`: The desktop top bar: wider, with the header tabs.
- `styles/scan-desk.css` `.app-header`: Desktop scan: the header pill narrows to the scan's centre column.

**Follow-ups:** screens that copy or restyle this part instead of using it.

- [ ] `screens/who-are-you/who-are-you.css` `.screen-bar`: Text back link instead of the framed back button.

## Day head and day gap

<a id="part-day-list"></a>

Dated lists (Expenses, Activity): the day in accent mono caps, and a dashed ··· gap between days that are not next to each other.

Canvas board: **PartDayList** (page "Shared parts"). Classes: `.day-head`, `.day-gap`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/day-list.light.webp" width="300" alt="Day head and day gap, light"></td><td><img src="parts/day-list.dark.webp" width="300" alt="Day head and day gap, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Day head | font-size 12px · letter-spacing 0.24px · color rgb(107, 90, 158) |

### `DayGap`

[components/DayGap.tsx](../../apps/web/src/components/DayGap.tsx). 2 files: screens/activity, screens/expenses.

**Follow-ups:** screens that copy or restyle this part instead of using it.

- [ ] `styles/activity.css` `.day-head`: Activity day head changes size.

## Sticky form footer

<a id="part-footer"></a>

The bottom of a full-screen form (Add expense, Edit, Refund, Items): one muted mono summary line, centred, then the block button. A problem (fix the fields, a failed save) replaces the summary line: the same centred line in red, no box (16 Dec).

Canvas board: **PartFooter** (page "Shared parts"). Classes: `.form-actions`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/footer.light.webp" width="300" alt="Sticky form footer, light"></td><td><img src="parts/footer.dark.webp" width="300" alt="Sticky form footer, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Footer | padding 8px 24px · gap normal |
| Summary | font-size 12px · color rgb(102, 100, 110) |

No component yet: screens write the classes above by hand.

**Variants** (part of the design):

- `styles/desk-panel.css` `.form-actions`: In a desktop panel the footer sits at the panel bottom.
- `styles/scan-desk.css` `.form-actions`: Desktop scan: the footer is pinned at the window's foot, as wide as the header pill.

**Follow-ups:** screens that copy or restyle this part instead of using it.

- [ ] `styles/compare.css` `.compare-footer`: Own sticky footer: use form-actions.
- [ ] `styles/receipt.css` `.assign-actions`: Assign items bottom bar: use form-actions.
- [ ] `styles/expenses.css` `.detail-actions`: Expense detail footer adds its own button row: use form-actions.

## Bottom sheet

<a id="part-sheet"></a>

A modal sheet from the bottom: grab handle, title and ×, then content (usually rows). ConfirmSheet is the delete / overpay confirm built on it.

Canvas board: **PartSheet** (page "Shared parts"). Classes: `.sheet`, `.sheet-backdrop`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/sheet.light.webp" width="300" alt="Bottom sheet, light"></td><td><img src="parts/sheet.dark.webp" width="300" alt="Bottom sheet, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Sheet | padding 10px 20px 24px · border-top-left-radius 28px |
| Title | font-size 18px |

### `BottomSheet`

[components/BottomSheet.tsx](../../apps/web/src/components/BottomSheet.tsx). 17 files: components (5), screens/balances, screens/categories (2), screens/expenses (4), screens/import, screens/members, screens/pay, screens/security (2).

| Prop | Type | |
| --- | --- | --- |
| `modal` | `Pick<ModalFocus<HTMLElement>, 'rootRef' \| 'onKeyDown'>` | From `useModal`: the dialog's ref and keys. |
| `look?` | `'filter' \| 'cat'` | `filter`: the sheets of the filter row and the date sheets; `cat`: the category sheet look. |
| `role?` | `'dialog' \| 'alertdialog'` | `alertdialog` for a sheet that confirms a delete or an overpayment. |
| `titleId` | `string` |  |
| `title` | `ReactNode` |  |
| `describedBy?` | `string` |  |
| `closeLabel` | `string` |  |
| `closeRef?` | `Ref<HTMLButtonElement>` |  |
| `hideClose?` | `boolean` | A sheet that closes by its backdrop or a swipe: the × is there for screen readers only. |
| `className?` | `string` | Classes after the look's own class. |
| `busy?` | `boolean` | A save runs: the backdrop does not close the sheet, and the `cat` × is disabled. |
| `portal?` | `boolean` | False when the caller already renders the sheet in a portal or inside the page. |
| `onClose` | `() => void` |  |
| `children` | `ReactNode` |  |

### `ConfirmSheet`

[components/ConfirmSheet.tsx](../../apps/web/src/components/ConfirmSheet.tsx). 9 files: screens/account, screens/balances, screens/expenses, screens/export, screens/members, screens/presets, screens/scan, screens/security, screens/settings.

| Prop | Type | |
| --- | --- | --- |
| `title` | `string` |  |
| `closeLabel` | `string` |  |
| `name?` | `string` | What the step is about, in a card: a name, a line under it, and an amount on the right. |
| `meta?` | `string` |  |
| `amount?` | `string` |  |
| `children` | `ReactNode` | What happens, and what stays. |
| `yes` | `string` |  |
| `yesIcon?` | `ReactNode` |  |
| `ready?` | `boolean` | False keeps the red button off, for example until the group name is typed. |
| `failed` | `string` | Shown when `onYes` throws; the sheet stays open. |
| `onYes` | `() => Promise<void>` |  |
| `onClose` | `() => void` |  |
| `returnRef?` | `RefObject<HTMLElement \| null>` |  |

**Follow-ups:** screens that copy or restyle this part instead of using it.

- [ ] `styles/delete-sheet.css` `.sheet`: Delete sheet restyles the sheet head: use ConfirmSheet.
- [ ] `styles/item-sheet.css` `.sheet`: Item sheet restyles the sheet head and ×.
- [ ] `styles/photos-sheet.css` `.sheet`: Photos sheet restyles the sheet head.
- [ ] `styles/versions-sheet.css` `.sheet`: Versions sheet restyles the sheet head.

## Sheet button row

<a id="part-sheet-actions"></a>

The buttons that end a sheet, card or short form: the main action first (accent, or the error fill for a delete), then the way out (Cancel, Back, Keep it) in secondary grey. With no click handler the main action is the form's submit button.

Canvas board: **PartSheetActions** (page "Shared parts"). Classes: `.button-row`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/sheet-actions.light.webp" width="300" alt="Sheet button row, light"></td><td><img src="parts/sheet-actions.dark.webp" width="300" alt="Sheet button row, dark"></td></tr></table>

### `SheetActions`

[components/SheetActions.tsx](../../apps/web/src/components/SheetActions.tsx). 9 files: screens/account, screens/attachments, screens/expenses, screens/export, screens/import, screens/members, screens/presets, screens/receipt-assign, screens/scan.

| Prop | Type | |
| --- | --- | --- |
| `primary` | `Action & { danger?: boolean }` |  |
| `secondary?` | `Action & { autoFocus?: boolean }` | Cancel, Back or Not now, after the main action. |

## Dropdown

<a id="part-dropdown"></a>

The app's own list for a choice (Paid by, Period, Day of month, From / To, currency): a raised card under the row with a tick on the chosen option, instead of the browser's select. Preset ▾ uses the same panel.

Canvas board: **PartDropdown** (page "Shared parts"). Classes: `.dropdown`, `.dropdown-field`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/dropdown.light.webp" width="300" alt="Dropdown, light"></td><td><img src="parts/dropdown.dark.webp" width="300" alt="Dropdown, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Panel | padding 4px 0px · border-radius 12px |
| Option | padding 8px 16px · font-size 14px |

### `Dropdown`

[components/Dropdown.tsx](../../apps/web/src/components/Dropdown.tsx). 4 files: components (2), screens/balances, screens/recurring.

| Prop | Type | |
| --- | --- | --- |
| `id` | `string` |  |
| `value` | `T` |  |
| `options` | `readonly T[]` |  |
| `groups?` | `readonly { label: string; options: readonly T[] }[]` | The options under headings ("Common currencies", "All currencies") instead of `options`. |
| `name` | `(option: T) => string` |  |
| `optionDisabled?` | `(option: T) => boolean` |  |
| `label?` | `string` | The trigger's name when no `<label htmlFor>` names it. |
| `labelledBy?` | `string` |  |
| `describedBy?` | `string` |  |
| `invalid?` | `boolean` |  |
| `disabled?` | `boolean` |  |
| `className` | `string` | The trigger: a row-wide clear button (`pick-row__input`) or a visible value. |
| `children?` | `ReactNode` | What the trigger shows; the chosen option's words by default. |
| `onChange` | `(option: T) => void` |  |

### `SelectRow`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 6 files: screens/create-group, screens/expenses, screens/export, screens/import (3).

| Prop | Type | |
| --- | --- | --- |
| `id` | `string` |  |
| `label` | `ReactNode` |  |
| `sub?` | `ReactNode` |  |
| `value` | `T` |  |
| `options` | `readonly T[]` |  |
| `groups?` | `readonly { label: string; options: readonly T[] }[]` | The options under headings ("Common currencies", "All currencies") instead of `options`. |
| `name` | `(option: T) => string` | The words of each option; the chosen one shows on the right with a ▾. |
| `selectLabel?` | `string` | The select's own name when the visible label is not enough ("Match for Ana"). |
| `optionDisabled?` | `(option: T) => boolean` |  |
| `invalid?` | `boolean` |  |
| `disabled?` | `boolean` |  |
| `onChange` | `(option: T) => void` |  |

## Progress bar

<a id="part-progress"></a>

The one bar for work done in steps: restoring a backup (history, then photos), the Settle Up and Splitwise import, reading a receipt, the camera's way to the next photo and the reader download. A rounded track with the primary fill; the count in words sits under it and is read out as it moves. With no total yet (making the group) a short fill sweeps the track (a still, faded bar under reduced motion).

Canvas board: **PartProgress** (page "Shared parts"). Classes: `.progress-bar`, `.progress`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/progress.light.webp" width="300" alt="Progress bar, light"></td><td><img src="parts/progress.dark.webp" width="300" alt="Progress bar, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Bar | height 8px · border-radius 999px |
| Count | font-size 14px |

### `ProgressBar`

[components/ProgressBar.tsx](../../apps/web/src/components/ProgressBar.tsx). 6 files: screens/export (2), screens/import, screens/scan (3).

| Prop | Type | |
| --- | --- | --- |
| `label` | `string` | The bar's accessible name ("Reading the receipt", "Restore progress"). |
| `value?` | `number` | How far along, out of `max`. Leave out while the length is not known yet: the bar sweeps. |
| `max?` | `number` |  |
| `status?` | `string` | The count in words under the bar ("Sending the photos: 121 of 131."), read out as it moves. |
| `size?` | `'thin'` | `thin`: a slim line beside text (the reader download). |
| `className?` | `string` |  |

## Code card

<a id="part-code-card"></a>

A code to read out or type on another device (a sign-in code, the check digits of a device code) in large mono type in a card, never translated: its QR code above it, and its rows (time left, Copy, New code) under it.

Canvas board: **PartCodeCard** (page "Shared parts"). Classes: `.account-code`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/code-card.light.webp" width="300" alt="Code card, light"></td><td><img src="parts/code-card.dark.webp" width="300" alt="Code card, dark"></td></tr></table>

### `CodeCard`

[components/CodeCard.tsx](../../apps/web/src/components/CodeCard.tsx). 1 files: screens/account.

| Prop | Type | |
| --- | --- | --- |
| `id` | `string` |  |
| `title` | `string` |  |
| `code` | `string` | The code or the check digits, in large mono type; never translated. |
| `before?` | `ReactNode` | Shown above the code, such as its QR code. |
| `children?` | `ReactNode` | Shown under the code: how long it lasts, its rows. |
