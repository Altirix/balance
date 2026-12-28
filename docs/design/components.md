# Shared parts

<!-- Written by `pnpm design:parts` from docs/design/parts.json and the component sources. Do not edit by hand. -->

The modules every screen is built from, as they are in the app: what each is, where it lives, its props,
where screens use it, its spacing, and the screens that still copy it. The design canvas has the same parts
on its page "Shared parts" (one board per part), and that page is the reference: change a part there first,
then here. Pictures come from the parts gallery (`apps/web/parts.html`, run `pnpm --filter @balance/web dev`
and open `/parts.html`), which draws each part with the real components and CSS.

New screen work uses these parts. `pnpm style:check` fails when a screen stylesheet restyles a part or adds
its own chip, pill, tabs, avatar, notice or footer; the known ones are the follow-ups below
(0 now). Screens: [Board vs app](README.md).

- [Card and section label](#part-card)
- [List (plain rows)](#part-list)
- [Text rows](#part-rows)
- [Icon rows](#part-nav-rows)
- [Tabs and Segments](#part-tabs)
- [Buttons](#part-buttons)
- [Transfer card](#part-transfers)
- [Icon card](#part-icon-card)
- [Chips](#part-chips)
- [Flag pills](#part-flags)
- [Member avatars and category tiles](#part-avatars)
- [People list](#part-person-rows)
- [Text field](#part-fields)
- [Field with hint and error](#part-field-block)
- [Amount field and amount hero](#part-amounts)
- [Copy pill](#part-pills)
- [Notices and errors](#part-notices)
- [Empty state](#part-empty)
- [Screen header](#part-header)
- [Day head and day gap](#part-day-list)
- [Search bar](#part-search)
- [Drop area](#part-drop-area)
- [Sticky form footer](#part-footer)
- [Bottom sheet](#part-sheet)
- [Sheet button row](#part-sheet-actions)
- [Dropdown](#part-dropdown)
- [Progress bar](#part-progress)
- [Code card](#part-code-card)
- [Round tick](#part-tick)
- [Read line](#part-read-line)
- [Panel](#part-panel)
- [Whole-row link](#part-reach-row)
- [Page with a foot note](#part-foot-page)
- [Sheet pill buttons](#part-pill-actions)
- [Check mark](#part-check-mark)
- [Detail list](#part-detail-list)
- [Chat bubble](#part-chat-bubble)

## Card and section label

<a id="part-card"></a>

Card or no card: ask whether it is one thing or several things of one kind (21 Dec). One thing gets a card: something you fill in (a form), one record and its facts (an expense's details, a bill's lines and total, what an import holds, After this payment) or a chart. Several things of one kind are a List. A button never looks like a card: a lone action is a pill button or a plain row. A section's name in mono caps sits above the rounded card. The card holds rows, a muted empty line, or a screen's own content. Labels sit outside (above) cards, never inside. `split-card--even` gives a card of charts the same padding all round (Summary); the plain preset (`split-card__preset--plain`) is text on the label line (board ScanItemsPreset); `empty-line--centred` is the quiet line alone under a card on a page (board SearchBOver).

Canvas board: **PartCard** (page "Shared parts"). Classes: `.card-section`, `.section-label`, `.split-card`, `.empty-line`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/card.light.webp" width="300" alt="Card and section label, light"></td><td><img src="parts/card.dark.webp" width="300" alt="Card and section label, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Card | padding 8px 16px · border-radius 20px · border-width 1px |
| Label | font-size 12px · letter-spacing 0.96px · margin-bottom 0px |
| Empty line | font-size 14px · padding 12px 0px |

### `Card`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 36 files: components (4), screens/account (3), screens/balances (3), screens/categories, screens/create-group, screens/expenses (7), screens/import (6), screens/item-names, screens/members, screens/presets (2), screens/recurring (2), screens/scan (2), screens/security, screens/settings, screens/summary.

| Prop | Type | |
| --- | --- | --- |
| `id` | `string` | Id of the title, for `aria-labelledby` of the card and of controls inside it. |
| `title` | `ReactNode` |  |
| `count?` | `ReactNode` | The muted part after the title: "· 3 people". |
| `action?` | `ReactNode` | Something at the right end of the name's line, such as "Preset ▾". |
| `className?` | `string` |  |
| `children` | `ReactNode` |  |

### `SectionLabel`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 9 files: screens/attachments, screens/categories (4), screens/expenses (3), screens/pay.

| Prop | Type | |
| --- | --- | --- |
| `id?` | `string` |  |
| `action?` | `ReactNode` |  |
| `children` | `ReactNode` |  |

### `RowGroup`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 5 files: screens/account (2), screens/export, screens/push, screens/settings.

| Prop | Type | |
| --- | --- | --- |
| `id` | `string` |  |
| `heading` | `string` |  |
| `children` | `ReactNode` |  |

**Variants** (part of the design):

- `styles/components.css` `.split-card`: An empty line as the first child keeps the card padding.
- `styles/scan-desk.css` `.card-section`: Desktop scan: card label lines share one height so the three columns' cards start level.
- `styles/scan-desk.css` `.section-label`: Same: every label line as tall as one with an action.

## List (plain rows)

<a id="part-list"></a>

Several things of one kind under a section label, where each row stands on its own: it opens, is picked or is switched by itself (people, groups, categories, expenses, bills, payment details, passkeys and sign-in methods, settings switches, and the choices in a pick sheet). Plain rows on the page, no box and no lines between them (approved 20 Dec, sheets plain-rows 1-3; rule written 21 Dec). Every row starts with its icon, tile or avatar so the eye has somewhere to land; dates to come hang from a dot on a line (`timeline-row`, a bill's next runs); other rows with nothing to lead them (bare numbers) stay in a Card. `IconTile` for rows with no category of their own (a preset), `CategoryTile` for a category or bill, `HandleTile` for a payment detail. The add row's + tile is as big as the tiles above it. `PlainRows` is the same list with no name above it (Archive this member, the ways to start a scan). Sheets follow the same rule: a pick list is plain rows (`pick-list` round the choices, `choice-row` on each: no box, no lines, the tint 8px past the text), a form is a card.

Canvas board: **Presets** (page "Shared parts"). Classes: `.plain-list`, `.pick-list`, `.choice-row`, `.timeline-row`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/list.light.webp" width="300" alt="List (plain rows), light"></td><td><img src="parts/list.dark.webp" width="300" alt="List (plain rows), dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| List | margin-left -8px · padding-left 8px |
| Add tile | width 36px · height 36px |

### `List`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 10 files: screens/account, screens/balances (3), screens/item-names, screens/members, screens/pay, screens/presets, screens/recurring, screens/summary.

### `PlainRows`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 5 files: screens/members (2), screens/pay, screens/push, screens/scan.

| Prop | Type | |
| --- | --- | --- |
| `label?` | `string` |  |
| `children` | `ReactNode` |  |

### `IconTile`

[components/CategoryTile.tsx](../../apps/web/src/components/CategoryTile.tsx). 3 files: screens/categories (2), screens/presets.

| Prop | Type | |
| --- | --- | --- |
| `Icon` | `ComponentType<{ className?: string }>` |  |
| `size?` | `TileSize` |  |

### `HandleTile`

[components/HandleLabel.tsx](../../apps/web/src/components/HandleLabel.tsx). 2 files: screens/members, screens/pay.

| Prop | Type | |
| --- | --- | --- |
| `provider` | `PaymentProvider` |  |

## Text rows

<a id="part-rows"></a>

Label on the left, value or control on the right, an optional muted second line. Rows in a text card are divided by a line; there is no line above the first row. AddRow is an action as a row: a round tile, then the words. PrintedName is the small second line of an item: what the receipt prints, under its readable name.

Canvas board: **PartRows** (page "Shared parts"). Classes: `.split-line`, `.open-row`, `.link-row`, `.pick-row`, `.add-row`, `.switch`, `.stepper`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/rows.light.webp" width="300" alt="Text rows, light"></td><td><img src="parts/rows.dark.webp" width="300" alt="Text rows, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Row | min-height 46px · padding 0px · gap 12px |
| Row label | font-size 15px · line-height 22.5px |
| Second line | font-size 12px · color rgb(102, 100, 110) |
| AddRow | min-height 52px · gap 12px · padding 0px |
| AddRow tile | width 28px · height 28px · border-radius 50% |

### `PrintedName`

[components/PrintedName.tsx](../../apps/web/src/components/PrintedName.tsx). 2 files: screens/expenses, screens/receipt-assign.

| Prop | Type | |
| --- | --- | --- |
| `name` | `string \| null` |  |

### `Rows`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 37 files: components, screens/account (4), screens/balances (2), screens/categories (2), screens/create-group, screens/expenses (6), screens/import (6), screens/item-names (2), screens/members (2), screens/pay, screens/presets (2), screens/receipt-assign, screens/recurring (3), screens/scan (2), screens/security, screens/settings.

| Prop | Type | |
| --- | --- | --- |
| `label?` | `string` |  |
| `children` | `ReactNode` |  |

### `Row`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 22 files: components, screens/account (3), screens/balances, screens/expenses (5), screens/import (4), screens/members (2), screens/receipt-assign, screens/recurring (3), screens/scan (2).

| Prop | Type | |
| --- | --- | --- |
| `Icon?` | `ComponentType<{ className?: string }>` | A mark before the label, as on More rows (a passkey's device). |
| `lead?` | `ReactNode` | A mark of its own in place of the icon, such as a member's avatar. |
| `label` | `ReactNode` |  |
| `sub?` | `ReactNode` |  |
| `className?` | `string` |  |
| `children?` | `ReactNode` |  |

### `OpenRow`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 7 files: screens/expenses, screens/import, screens/item-names, screens/members, screens/pay, screens/receipt-assign, screens/scan.

| Prop | Type | |
| --- | --- | --- |
| `lead?` | `ReactNode` | The row's tile or icon before the label. |
| `label` | `ReactNode` |  |
| `sub?` | `ReactNode` |  |
| `to?` | `string` | A link to this path; without it the row is a button. |
| `onClick?` | `() => void` |  |
| `disabled?` | `boolean` |  |
| `aside?` | `ReactNode` | Shown before the ›, such as small pictures. |
| `value?` | `ReactNode` | Shown in place of the ›: the amount of a row that opens in place (a receipt's charges). |
| `expanded?` | `boolean` | A button row that opens in place: false while it is closed (aria-expanded). |
| `detail?` | `ReactNode` | What the row shows under itself while it is open in place (an item of a saved receipt). |

### `LinkRow`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 3 files: screens/item-names, screens/presets, screens/recurring.

| Prop | Type | |
| --- | --- | --- |
| `to` | `string` |  |
| `lead?` | `ReactNode` | The row's tile or icon before the label. |
| `label` | `ReactNode` |  |
| `sub?` | `ReactNode` |  |
| `value?` | `ReactNode` | The value on the right, before the ›. |
| `name?` | `string` | The link's name when the visible words are not enough ("Edit Rent"). |

### `SelectRow`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 5 files: screens/create-group, screens/expenses, screens/import (3).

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

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 3 files: screens/expenses, screens/import (2).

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

[components/form/fields.tsx](../../apps/web/src/components/form/fields.tsx). 4 files: screens/import, screens/push, screens/recurring, screens/scan.

| Prop | Type | |
| --- | --- | --- |
| `id` | `string` |  |
| `label` | `string` |  |
| `sub?` | `string` |  |
| `checked` | `boolean` |  |
| `onChange` | `(checked: boolean) => void` |  |

### `AddRow`

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 18 files: screens/account, screens/categories, screens/create-group, screens/expenses (4), screens/item-names (2), screens/members (3), screens/presets (2), screens/recurring (2), screens/scan, screens/who-are-you.

| Prop | Type | |
| --- | --- | --- |
| `label` | `ReactNode` |  |
| `sub?` | `ReactNode` | A muted second line under the label ("I'm not listed"). |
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
| `direction` | `'owes' \| 'owed' \| 'settled'` | Colours the amount; also `data-direction` on the link. |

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

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 9 files: screens/account (4), screens/export, screens/members, screens/pay, screens/scan, screens/settings.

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

One segmented row: a grey track, the chosen option a raised white pill. Tabs switch a panel under them (Equal / Shares / Exact / Items, Repeats every). Segments are the same row for a choice with no panel (period, All / Some items, scan readers), single or several on. Segments look="pills" is the filter row over a list (board Activity: All / Mine / Edits): separate outlined pills that scroll, the chosen one dark.

Canvas board: **PartTabs** (page "Shared parts"). Classes: `.split-card__methods`, `.segments--scroll`, `.segments--pills`, `.segments--large`, `.period-control`.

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

[components/Segments.tsx](../../apps/web/src/components/Segments.tsx). 5 files: components, screens/expenses, screens/receipt-pictures, screens/scan, screens/search.

| Prop | Type | |
| --- | --- | --- |
| `label` | `string` |  |
| `options` | `readonly T[]` |  |
| `value` | `T \| readonly T[]` | The chosen option, or every option that is on when several can be. |
| `name` | `(option: T) => string` |  |
| `disabled?` | `(option: T) => boolean` |  |
| `scroll?` | `boolean` | Lets a long row (five periods) scroll sideways instead of squeezing. |
| `look?` | `'pills' \| 'large'` | `pills`: separate outlined pills, the chosen one dark (board Activity: All / Mine / Edits), for a filter over a list rather than a choice in a form. `large`: taller segments in the body's sans type, the chosen one bold (the Date sheet's Day / Range / Before / After). |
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

## Buttons

<a id="part-buttons"></a>

Pills. Primary is the accent fill, secondary a grey fill with no frame, danger the error fill, ghost words only. Block buttons fill the width (form footers). Icon buttons are 44px round, framed in headers. Disabled is the same look at 45% opacity. A screen's main actions sit in MainActions (Add expense, Scan receipt: 52 high, the first filling the phone's row). `button--icon` is a bare icon on a row, a 44px target with no pill of its own (the shares ⚖ of an Assign items line). `button--delete` keeps a secondary pill's words red (Delete, Remove); `button--lone` centres a lone action under a card (Delete item, Delete charge). A button never looks like a card.

Canvas board: **PartButtons** (page "Shared parts"). Classes: `.button`, `.icon-button`, `.header-add`, `.main-actions`.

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
- `styles/scan-desk.css` `.button`: Desktop scan footer: Use these items takes half the bar.

## Transfer card

<a id="part-transfers"></a>

The soft accent card of transfers: a mono head line (the title in the accent, the muted total, an optional link such as Settle up ›), my transfers as rows with a round button (an accent chevron to pay, a quiet tick to receive), the others' as muted lines. Every row opens the transfer. RoundGo, big, also ends a member's single transfer card.

Canvas board: **Main** (page "Shared parts"). Classes: `.transfers`, `.round-go`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/transfers.light.webp" width="300" alt="Transfer card, light"></td><td><img src="parts/transfers.dark.webp" width="300" alt="Transfer card, dark"></td></tr></table>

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
| `pays` | `boolean` | I pay the other member (a chevron), or they pay me (a tick). |
| `other` | `string` | The other member's name. |
| `amount` | `string` | The amount, formatted. |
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

A surface card with a round accent icon, a title and a muted line, for a state with nothing to list (Nothing to settle, Invite the others), with an optional CopyPill and a status line under it.

Canvas board: **Settled** (page "Shared parts"). Classes: `.icon-card`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/icon-card.light.webp" width="300" alt="Icon card, light"></td><td><img src="parts/icon-card.dark.webp" width="300" alt="Icon card, dark"></td></tr></table>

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

## Chips

<a id="part-chips"></a>

Small pills that add or pick one thing. The member chip (MemberChip: avatar, then the name) is the one look for a person: choosing who in Assign items, and adding people to a split, the payers or an item, with Everyone (their avatars overlapping, MemberStack) and the dashed All N members. The cat-chip picks a category or a day; the search filter chip is its own.

Canvas board: **PartChips** (page "Shared parts"). Classes: `.cat-chip`, `.cat-chips`, `.chip`, `.member-chip`, `.search-chip`, `.search-add`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/chips.light.webp" width="300" alt="Chips, light"></td><td><img src="parts/chips.dark.webp" width="300" alt="Chips, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Chip | min-height auto · padding 0px 16px 0px 12px · font-size 13px |
| Member chip | min-height 44px · padding 0px 16px 0px 5px · font-size 14px |
| Search chip | min-height auto · padding 0px 4px 0px 0px · font-size 13px |

### `MemberChip`

[components/MemberChip.tsx](../../apps/web/src/components/MemberChip.tsx). 3 files: components, screens/expenses (2).

| Prop | Type | |
| --- | --- | --- |
| `name` | `string` |  |
| `tone` | `number` | Position of the member in join order: picks the avatar tone. |
| `text?` | `string` | The words on the chip; the member's name when left out (for example "You"). |

## Flag pills

<a id="part-flags"></a>

Why something needs a look, as small tinted pills with a dot, one tone per reason (a scanned line: the numbers do not add up, the reader was unsure, read twice, the readers differ, only one reader found it). A status, not a control: a pill that adds or picks is a chip.

Canvas board: **ScanItemsFlags** (page "Shared parts"). Classes: `.flag-pills`, `.flag-pill`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/flags.light.webp" width="300" alt="Flag pills, light"></td><td><img src="parts/flags.dark.webp" width="300" alt="Flag pills, dark"></td></tr></table>

### `FlagPills`

[components/FlagPills.tsx](../../apps/web/src/components/FlagPills.tsx). 1 files: screens/scan.

| Prop | Type | |
| --- | --- | --- |
| `flags` | `readonly { key: string; look: FlagLook; text: string }[]` |  |

## Member avatars and category tiles

<a id="part-avatars"></a>

A member's initial on one of seven tones (picked by join order, so a member keeps one colour), and a category's line icon on a round tile in its tone. The row size (32px) starts a list row or chip: Balances, Payments, Members, expense shares, Assign items; the mini size (24px) marks who has a receipt line. Other sizes are the boards' own, each a `size`: stack (22, who had an item), toggle (26, a member's toggle on a wide item row), group (34, the group card), tile (36, as big as a row's category tile on Activity), pair (48, payer and receiver on Settle up), head (56, a member's page); the default is 40. MemberStack tucks mini avatars under each other, ringed in the colour behind them, with a "+N" circle past its max: Paid by on an expense's details, the Members row of More. Both are decorative: the name is always written beside them.

Canvas board: **PartAvatars** (page "Shared parts"). Classes: `.member-avatar`, `.member-stack`, `.cat-tile`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/avatars.light.webp" width="300" alt="Member avatars and category tiles, light"></td><td><img src="parts/avatars.dark.webp" width="300" alt="Member avatars and category tiles, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Avatar | width 40px · height 40px · font-size 15px |
| Avatar (row) | width 32px · height 32px · font-size 13px |
| Category tile (row) | width 36px · height 36px |

### `MemberAvatar`

[components/MemberAvatar.tsx](../../apps/web/src/components/MemberAvatar.tsx). 20 files: components (3), screens/activity, screens/balances (4), screens/expenses (5), screens/import, screens/members, screens/receipt-assign (2), screens/search, screens/summary, screens/who-are-you.

| Prop | Type | |
| --- | --- | --- |
| `name` | `string` |  |
| `index` | `number` | Position of the member in join order: picks the tone, so a member keeps one colour. |
| `size?` | `AvatarSize` | Leave it out for the 40px default. `row` (32): the tile at the start of a list row or chip (Balances, Payments, Members, Assign items). `mini` (24): the overlapping marks of who has a receipt line. `stack` (22): who had an item, on its row. `toggle` (26): a member's toggle on an item row on a wide window. `group` (34): the people of the group card (board Desktop). `tile` (36): as big as a list row's category tile (Activity). `pair` (48): payer and receiver (Settle up). `head` (56): the head of a member's page. |
| `className?` | `string` |  |

### `MemberStack`

[components/MemberAvatar.tsx](../../apps/web/src/components/MemberAvatar.tsx). 4 files: components (2), screens/receipt-assign, screens/settings.

| Prop | Type | |
| --- | --- | --- |
| `members` | `readonly { id: string; name: string; tone: number }[]` |  |
| `max?` | `number` |  |

### `CategoryTile`

[components/CategoryTile.tsx](../../apps/web/src/components/CategoryTile.tsx). 15 files: components (4), screens/activity, screens/balances, screens/categories (5), screens/expenses, screens/recurring, screens/search, screens/summary.

| Prop | Type | |
| --- | --- | --- |
| `visual` | `CategoryVisual` |  |
| `size?` | `TileSize` |  |

## People list

<a id="part-person-rows"></a>

A person as a row of a plain list (List, PlainRows or `plain-list`): avatar, name, a line under it, and a tag ("This device") or a chevron at the end. Members and Who are you use it; their actions ("Add a member", "I'm not listed", "Change who you are") are AddRows, with the + tile as big as the avatars.

Canvas board: **Members** (page "Shared parts"). Classes: `.person-row`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/person-rows.light.webp" width="300" alt="People list, light"></td><td><img src="parts/person-rows.dark.webp" width="300" alt="People list, dark"></td></tr></table>

### `PersonRow`

[components/PersonRow.tsx](../../apps/web/src/components/PersonRow.tsx). 2 files: screens/members, screens/who-are-you.

| Prop | Type | |
| --- | --- | --- |
| `lead` | `ReactNode` | The avatar. |
| `name` | `ReactNode` |  |
| `sub?` | `ReactNode` |  |
| `tag?` | `string` | A short tag at the end, such as "This device". |
| `chevron?` | `boolean` | The end chevron. Default: shown unless there is a tag. |
| `label` | `string` |  |
| `disabled?` | `boolean` |  |
| `onClick` | `() => void` |  |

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
| `sum?` | `{ currency: string; onText: (value: string) => void }` | A money row: it takes a sum in this currency, and `onText` gets what was typed or its total. |

### `FieldProblems`

[components/FieldRow.tsx](../../apps/web/src/components/FieldRow.tsx). 12 files: components, screens/categories (2), screens/create-group, screens/expenses (3), screens/item-names, screens/members, screens/presets, screens/recurring (2).

| Prop | Type | |
| --- | --- | --- |
| `problems` | `readonly FieldProblem[]` |  |

## Field with hint and error

<a id="part-field-block"></a>

A label above its control, a muted hint under it, the error in red under the hint, and an optional warning after the field that the control points to (a name that looks like a member's). An empty field with an error asks in place, as FieldRow does. Forms outside a card use it: add a member, settle with others, a passkey's name. FieldBlock quiet has a muted label of normal weight a little further from its control (Settle up From / To); `field__hint--small` is a 12px hint for a group of fields.

Canvas board: **PartFieldBlock** (page "Shared parts"). Classes: `.field`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/field-block.light.webp" width="300" alt="Field with hint and error, light"></td><td><img src="parts/field-block.dark.webp" width="300" alt="Field with hint and error, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Label | font-size 14px · margin-bottom 0px |
| Hint | font-size 14px · margin-top 0px |

### `FieldBlock`

[components/FieldBlock.tsx](../../apps/web/src/components/FieldBlock.tsx). 5 files: components, screens/account, screens/balances, screens/members, screens/presets.

| Prop | Type | |
| --- | --- | --- |
| `id` | `string` |  |
| `label` | `string` |  |
| `hint?` | `string \| null` |  |
| `error?` | `string \| null` |  |
| `ask?` | `{ value: string; text: string }` | The control's text and the short ask it shows in red as its placeholder when it is empty with an error ("Enter a name"); the error itself is then for screen readers only, as in FieldRow. |
| `quiet?` | `boolean` | A muted label of normal weight, a little further from its control (Settle up From / To). |
| `notice?` | `{ id: string; text: ReactNode } \| null` | A warning under the field that the control points to, such as a name that looks like another. |
| `children` | `(aria: { 'aria-invalid': true \| undefined; 'aria-describedby': string \| undefined; placeholder?: string; }) => ReactNode` | The control, given its `aria-invalid` and `aria-describedby`, and the ask as its placeholder. |

## Amount field and amount hero

<a id="part-amounts"></a>

Money typed in a form is a row of a card (FieldRow with the currency as its unit), with errors shown as for text (red value, FieldProblems line under the card). The hero of Add expense, Refund and Settle up is one size-40 mono amount (MoneyField). It and AmountField take a sum (SumField): while one is typed in on a phone, or holds a sum, a bar over its label has + − × ÷ and the total, and leaving the field leaves the total in it. The amount hero shows a total: mono caps label, the amount at 40, a muted line. Owes is red, owed green; the sign and £ are a lighter tint. The typed hero of Settle up can have a muted line under it (`amount-hero__hint`). Pay and a payment keep their amount box (AmountField, board Pay): the symbol before the value and "edit" after it, in a field box.

Canvas board: **PartAmounts** (page "Shared parts"). Classes: `.money-field`, `.money-hero`, `.amount-hero`, `.amount-hero-text`, `.amount-field`, `.sum-bar`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/amounts.light.webp" width="300" alt="Amount field and amount hero, light"></td><td><img src="parts/amounts.dark.webp" width="300" alt="Amount field and amount hero, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Hero amount | font-size 40px · line-height 48px |

### `MoneyField`

[components/form/fields.tsx](../../apps/web/src/components/form/fields.tsx). 6 files: screens/balances (2), screens/expenses (3), screens/recurring.

| Prop | Type | |
| --- | --- | --- |
| `id?` | `string` |  |
| `label` | `string` |  |
| `value` | `string` |  |
| `currency` | `string` |  |
| `onChange` | `(value: string) => void` |  |
| `hint?` | `string` | For screen readers: shown on focus it would move the form under the finger that is tapping. |
| `error?` | `string \| null` |  |
| `hideLabel?` | `boolean` | Hide the visible label. The label stays for screen readers. |
| `onBlur?` | `() => void` |  |

### `AmountHero`

[components/AmountHero.tsx](../../apps/web/src/components/AmountHero.tsx). 7 files: screens/activity, screens/balances (2), screens/expenses (2), screens/landing, screens/summary.

| Prop | Type | |
| --- | --- | --- |
| `label` | `ReactNode` |  |
| `labelKind?` | `'caps' \| 'line' \| { title: string; big?: boolean }` | How the line above the amount reads: mono caps ("YOU OWE THE GROUP", the default), a plain line (Bill check), or the screen's title (Expense detail; Member: the name, `big`). |
| `tone?` | `'owes' \| 'owed' \| 'settled' \| 'deleted'` | Red for owes, green for owed, muted with the title struck through for a deleted item. |
| `sub?` | `ReactNode` | The muted line under the amount. |
| `children?` | `ReactNode` | The amount, usually `<Money />`; none while there is nothing to show yet. |

### `Money`

[components/AmountHero.tsx](../../apps/web/src/components/AmountHero.tsx). 6 files: screens/activity, screens/balances (2), screens/expenses, screens/landing, screens/summary.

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
| `sum?` | `{ currency: string; onText: (value: string) => void }` | A money row: it takes a sum in this currency, and `onText` gets what was typed or its total. |

### `AmountField`

[components/form/AmountField.tsx](../../apps/web/src/components/form/AmountField.tsx). 1 files: screens/pay.

| Prop | Type | |
| --- | --- | --- |
| `id` | `string` |  |
| `label` | `string` |  |
| `value` | `string` |  |
| `currency` | `string` |  |
| `onChange` | `(value: string) => void` |  |
| `error?` | `string \| null` |  |
| `hint?` | `string` |  |

### `SumField`

[components/form/SumField.tsx](../../apps/web/src/components/form/SumField.tsx). 2 files: components (2).

| Prop | Type | |
| --- | --- | --- |
| `value` | `string` |  |
| `currency` | `string` |  |
| `onChange` | `(value: string) => void` |  |
| `onBlur?` | `() => void` |  |
| `className` | `string` |  |
| `children` | `( input: ReturnType<typeof useSum>['input'], ref: RefObject<HTMLInputElement \| null>, ) => ReactNode` | The field around its input, which takes `input` and the ref. |

**Variants** (part of the design):

- `styles/money-hero.css` `.money-field`: The typed hero amount shares AmountHero sizes (sweep 02b).
- `styles/money-hero.css` `.field`: The hero amount label is the AmountHero mono caps label.

## Copy pill

<a id="part-pills"></a>

Text that copies itself when tapped (group link, IBAN): the whole pill is one button with the copy icon, a status line under it. CopyPill is the round pill of a card (the group link on Invite the others), with no label above it. CopyButton is the bare icon beside a value typed in place (an item's name in its sheet); it turns into a check once copied.

Canvas board: **PartCopyPill** (page "Shared parts"). Classes: `.link-pill`, `.copy-pill`, `.copy-button`.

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

### `CopyPill`

[components/IconCard.tsx](../../apps/web/src/components/IconCard.tsx). 1 files: screens/balances.

| Prop | Type | |
| --- | --- | --- |
| `text` | `string` |  |
| `label` | `string` |  |
| `onClick` | `() => void` |  |

### `CopyButton`

[components/CopyButton.tsx](../../apps/web/src/components/CopyButton.tsx). 2 files: screens/expenses, screens/receipt-assign.

| Prop | Type | |
| --- | --- | --- |
| `text` | `string` |  |
| `label` | `string` | Accessible name, such as "Copy name". |
| `copied` | `string` |  |
| `copyFailed` | `string` |  |

## Notices and errors

<a id="part-notices"></a>

A notice line in the page: info, warning or error. FieldError is the red line under a field or a form. A short "done" message (added, saved, deleted, copied) is a Toast: a success notice fixed above the tab bar that leaves after 5 seconds and never moves the page (boards CategoriesDeleted, CategoryDetailYours). The header's sync pill and notice cards are on board HeaderNotices. A new version is an UpdateCard: one line with Update and a cross for later; orange, without the cross and in place of the sync pill, while this device cannot sync until it updates. Looks for a place of their own: bar (Notice look="bar", a short line under a control row with a bar in the tone colour), link (`notice--link`, the whole notice one link in a dashed frame: receipts waiting on Balances) and framed (`notice--framed`, a warning card whose items each have `notice__title`, `notice__text` and `notice__item-actions` with `notice__pill` and `notice__ok`: the conflict card, board ExpenseDetailConflict).

Canvas board: **PartNotices** (page "Shared parts"). Classes: `.notice`, `.toast-region`, `.toast`, `.field__error`, `.sync-pill`, `.sync-notices`, `.app-notices`, `.update-banner`, `.update-card`, `.sync-pill-wrap`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/notices.light.webp" width="300" alt="Notices and errors, light"></td><td><img src="parts/notices.dark.webp" width="300" alt="Notices and errors, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Notice | padding 16px · border-radius 20px · font-size 15px |

### `Notice`

[components/Notice.tsx](../../apps/web/src/components/Notice.tsx). 43 files: components (3), screens/account (5), screens/activity (2), screens/attachments (2), screens/balances, screens/categories (2), screens/create-group, screens/expenses (5), screens/import (2), screens/members (2), screens/pay, screens/presets, screens/push (2), screens/receipt-assign (2), screens/recurring (2), screens/scan (8), screens/security (2).

| Prop | Type | |
| --- | --- | --- |
| `children?` | `ReactNode` |  |
| `tone?` | `'info' \| 'success' \| 'warning' \| 'error'` |  |
| `look?` | `'bar'` |  |
| `role?` | `'alert' \| 'status'` |  |
| `id?` | `string` |  |
| `className?` | `string` |  |

### `FieldError`

[components/Notice.tsx](../../apps/web/src/components/Notice.tsx). 17 files: features/retention, screens/balances, screens/expenses, screens/export, screens/import (7), screens/members, screens/pay, screens/push (2), screens/settings, screens/who-are-you.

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

### `UpdateCard`

[components/UpdateBanner.tsx](../../apps/web/src/components/UpdateBanner.tsx). Not used by any screen yet.

| Prop | Type | |
| --- | --- | --- |
| `toSync` | `boolean` |  |

## Empty state

<a id="part-empty"></a>

A whole page with nothing to show: a tile, a title, one line, one secondary button. Inside a card use the muted empty line instead (Card). A page that stands for an event (Group deleted, Page not found, a record of the route that is gone: NotFound in screens/RecordPage.tsx) is a StatusPage: a grey icon tile or a code such as 404, the page heading, one line and one full-width primary button, left-aligned. EmptyState look="done" is good news in place of a list: a round tint tile, a larger title, read out as one status (board SettleUpSettled).

Canvas board: **PartEmpty** (page "Shared parts"). Classes: `.empty-state`, `.status-page`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/empty.light.webp" width="300" alt="Empty state, light"></td><td><img src="parts/empty.dark.webp" width="300" alt="Empty state, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Tile | width 64px · height 64px · border-radius 20px |

### `EmptyState`

[components/EmptyState.tsx](../../apps/web/src/components/EmptyState.tsx). 5 files: screens/activity, screens/balances, screens/expenses, screens/members, screens/summary.

| Prop | Type | |
| --- | --- | --- |
| `icon` | `ReactNode` | A line icon from components/icons, shown on a soft accent tile. |
| `title` | `string` |  |
| `text?` | `string` | One line under the title: what is missing or what is wrong. |
| `action?` | `ReactNode` | One action, drawn as a secondary button (sweep 03). |
| `look?` | `'done'` | `done`: good news in place of a list (board SettleUpSettled, everyone settled): a round tint tile, a larger title, and the whole state read out as one status. |

### `StatusPage`

[components/StatusPage.tsx](../../apps/web/src/components/StatusPage.tsx). 2 files: screens/NotFound.tsx, screens/settings.

| Prop | Type | |
| --- | --- | --- |
| `mark` | `{ icon: ReactNode } \| { code: string }` | A line icon from components/icons on a grey tile, or a short code such as "404". |
| `title` | `string` |  |
| `text` | `ReactNode` | One line under the title: what happened. |
| `action` | `ReactNode` | The way on: one full-width primary button. |
| `titleId?` | `string` |  |

## Screen header

<a id="part-header"></a>

The screen's bar in the floating header pill: a framed back button, the title in Maple Mono, at most one action at the end (a framed + to add). On the five group tabs the back button goes to the previous screen (TabBack). The group name, with switch arrows after it, links to Your groups (GroupName). Where the way back is a place in words, a text link `screen-bar__text-back` takes the back button's place ("‹ Members", board JoinFromSettings). The group home's head is GreetingHero (meta line, "Hi, <name>", the amount), and a framed icon button at the end of the pill is HeaderButton. HeaderDelete is the red trash there that removes what the whole screen shows and asks first (Delete on a payment, Clear all on Scanned receipt).

Canvas board: **PartHeader** (page "Shared parts"). Classes: `.screen-bar`, `.page-header`, `.app-header`, `.header-tabs`, `.greeting-hero`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/header.light.webp" width="300" alt="Screen header, light"></td><td><img src="parts/header.dark.webp" width="300" alt="Screen header, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Bar | min-height 0px · gap 12px · padding 0px |

### `PageHeader`

[components/PageHeader.tsx](../../apps/web/src/components/PageHeader.tsx). 43 files: components, screens/account, screens/activity (3), screens/balances (3), screens/categories (2), screens/create-group (2), screens/expenses (7), screens/export (2), screens/import (2), screens/item-names, screens/join, screens/members (2), screens/pay, screens/presets (2), screens/receipt-assign, screens/recurring, screens/scan (8), screens/security, screens/settings, screens/who-are-you.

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

### `GroupName`

[components/GroupName.tsx](../../apps/web/src/components/GroupName.tsx). 3 files: app, screens/balances, screens/summary.

| Prop | Type | |
| --- | --- | --- |
| `name` | `string` |  |
| `dot?` | `boolean` |  |

### `ScreenBar`

[components/HeaderSlot.tsx](../../apps/web/src/components/HeaderSlot.tsx). 6 files: components (2), screens/balances, screens/landing, screens/summary, screens/who-are-you.

### `SyncPill`

[components/SyncPill.tsx](../../apps/web/src/components/SyncPill.tsx). 1 files: app.

### `HeaderButton`

[components/HeaderButton.tsx](../../apps/web/src/components/HeaderButton.tsx). 2 files: screens/balances, screens/landing.

| Prop | Type | |
| --- | --- | --- |
| `label` | `string` |  |
| `Icon` | `ComponentType<{ className?: string }>` |  |
| `onClick` | `() => void` |  |

### `HeaderDelete`

[components/HeaderButton.tsx](../../apps/web/src/components/HeaderButton.tsx). 3 files: screens/balances, screens/expenses, screens/scan.

| Prop | Type | |
| --- | --- | --- |
| `label` | `string` |  |
| `onClick` | `() => void` |  |
| `ref?` | `Ref<HTMLButtonElement>` |  |

### `GreetingHero`

[components/GreetingHero.tsx](../../apps/web/src/components/GreetingHero.tsx). 3 files: screens/balances, screens/landing, screens/who-are-you.

| Prop | Type | |
| --- | --- | --- |
| `meta` | `string \| null` | The mono caps line on top (people, currency, since when); null for none. |
| `title` | `ReactNode` | The screen's h1; an `<em>` in it shows in the accent ("Hi, <em>Ana</em>"). |
| `children?` | `ReactNode` | What follows the title: an `AmountHero`, or a `GreetingHint`. |

**Variants** (part of the design):

- `styles/desktop.css` `.app-header`: The desktop top bar: wider, with the header tabs.
- `styles/scan-desk.css` `.app-header`: Desktop scan: the header pill narrows to the scan's centre column.

## Day head and day gap

<a id="part-day-list"></a>

Dated lists (Expenses, Activity), one DayList with each screen's rows: the day in accent mono caps, rules between the rows of a day, "Show more" under the list, and a dashed ··· gap between days that are not next to each other. `day-head--sticky` keeps the head under the header pill as the list scrolls (Expenses, Activity); its band covers the rows' reach and, while stuck, the rows fade in from under it.

Canvas board: **PartDayList** (page "Shared parts"). Classes: `.day-head`, `.day-gap`, `.day-list__rows`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/day-list.light.webp" width="300" alt="Day head and day gap, light"></td><td><img src="parts/day-list.dark.webp" width="300" alt="Day head and day gap, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Day head | font-size 12px · letter-spacing normal · color rgb(107, 90, 158) |

### `DayList`

[components/DayList.tsx](../../apps/web/src/components/DayList.tsx). 2 files: screens/activity, screens/expenses.

| Prop | Type | |
| --- | --- | --- |
| `label` | `string` | What the list is to a screen reader ("Activity, newest first"). |
| `idBase` | `string` | Starts the day heads' ids, so each day's rows are named by its head. |
| `days` | `readonly D[]` |  |
| `dayKey` | `(day: D) => string` |  |
| `head` | `(day: D) => ReactNode` | What the day head says (the day, and on Expenses its total). |
| `rowKey` | `(row: D['rows'][number]) => string` |  |
| `row` | `(row: D['rows'][number]) => ReactNode` |  |
| `openKey?` | `string \| null` | The row open beside the list: it is brought into view. |
| `gaps` | `boolean` | Shows the ··· marker above a day with empty days before it (off while a search or filter skips days on purpose). |
| `more` | `{ text: string; onMore: () => void; ref: Ref<HTMLButtonElement> } \| null` | The "Show more" button, while rows are left to show; `ref` loads them as it nears view. |

### `DayGap`

[components/DayGap.tsx](../../apps/web/src/components/DayGap.tsx). 1 files: components.

## Search bar

<a id="part-search"></a>

A list's search (Expenses, Activity): a pill field with the search icon on a band that stays stuck under the header pill while the list scrolls, with what belongs to it (Expenses' suggestions and filter chips, Activity's filter pills) under the field. Day heads stick under it; while stuck, the rows fade in from under it.

Canvas board: **PartSearch** (page "Shared parts"). Classes: `.search-bar`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/search.light.webp" width="300" alt="Search bar, light"></td><td><img src="parts/search.dark.webp" width="300" alt="Search bar, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Field | height 44px · border-radius 999px · padding 0px 4px 0px 14px |

### `SearchBar`

[components/SearchBar.tsx](../../apps/web/src/components/SearchBar.tsx). 2 files: screens/expenses, screens/search.

| Prop | Type | |
| --- | --- | --- |
| `label` | `string` |  |
| `placeholder` | `string` |  |
| `value` | `string` |  |
| `onChange` | `(value: string) => void` |  |
| `onFocus?` | `() => void` |  |
| `onEnter?` | `() => void` | Enter in the field; without it, nothing. |
| `inputRef?` | `Ref<HTMLInputElement>` |  |
| `id?` | `string` |  |
| `describedBy?` | `string` |  |
| `open?` | `boolean` | The field shows its accent border while what it controls is open. |
| `end?` | `ReactNode` | A button at the field's end (the Expenses Filters button). |
| `children?` | `ReactNode` | What sits under the field and stays stuck with it (suggestions, filters). |

## Drop area

<a id="part-drop-area"></a>

Where files go on a computer (the start of a scan): a dashed accent box with what to drop, how to paste, and a button that opens the file picker. The drop itself lands anywhere on the window. A phone has the pick rows instead.

Canvas board: **PartDropArea** (page "Shared parts"). Classes: `.drop-area`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/drop-area.light.webp" width="300" alt="Drop area, light"></td><td><img src="parts/drop-area.dark.webp" width="300" alt="Drop area, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Box | padding 36px 20px · border-radius 20px · gap 8px |

### `DropArea`

[components/DropArea.tsx](../../apps/web/src/components/DropArea.tsx). 1 files: screens/scan.

| Prop | Type | |
| --- | --- | --- |
| `Icon` | `ComponentType<{ className?: string }>` |  |
| `title` | `string` |  |
| `sub` | `string` |  |
| `button` | `string` |  |
| `onChoose` | `() => void` |  |

## Sticky form footer

<a id="part-footer"></a>

The bottom of a full-screen form (Add expense, Edit, Refund, Items): one muted mono summary line, centred, then the block button. On Assign items of a saved receipt and the import steps two buttons share the row (`button-row--fill`), the main one last. A screen or form that ends in a main action ends in FormFooter, so the button floats while the screen scrolls; SaveRow is the FormFooter of a form that saves. A sheet, and a page of one field, keep the button in place. A problem (fix the fields, a failed save) replaces the summary line: the same centred line in red, no box (16 Dec). `form-actions--end` is the foot of a screen that is not a form (an expense, a deleted item), at the bottom of its column wherever it is shown.

Canvas board: **PartFooter** (page "Shared parts"). Classes: `.form-actions`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/footer.light.webp" width="300" alt="Sticky form footer, light"></td><td><img src="parts/footer.dark.webp" width="300" alt="Sticky form footer, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Footer | padding 8px 24px · gap normal |
| Summary | font-size 12px · color rgb(102, 100, 110) |

### `FormFooter`

[components/FormFooter.tsx](../../apps/web/src/components/FormFooter.tsx). 12 files: components, screens/balances, screens/categories, screens/create-group (2), screens/expenses, screens/import (3), screens/members (2), screens/pay.

| Prop | Type | |
| --- | --- | --- |
| `summary?` | `ReactNode` | One muted line over the buttons: what the action does. |
| `problem?` | `ReactNode` | What to fix, or why the action failed: in place of the summary, in red. |
| `lineId?` | `string` | An id for the line, when a button is described by it. |
| `children` | `ReactNode` | One block button, or two in a `button-row--fill` with the main one last. |

### `SaveRow`

[components/SaveRow.tsx](../../apps/web/src/components/SaveRow.tsx). 5 files: screens/balances, screens/expenses, screens/item-names, screens/presets, screens/recurring.

| Prop | Type | |
| --- | --- | --- |
| `summary?` | `ReactNode` | What is about to be saved, such as the split; none when the fields say it all. |
| `problem` | `string \| null` | Fields to fix after a try, or why a save failed: in place of the summary, in red. |
| `busy` | `boolean` |  |
| `label` | `string` |  |
| `blockedBy?` | `string \| undefined` | Save waits for something the form says at this id. |
| `disabled?` | `boolean` |  |

**Variants** (part of the design):

- `styles/desk-panel.css` `.form-actions`: In a desktop panel the footer sits at the panel bottom.
- `styles/scan-desk.css` `.form-actions`: Desktop scan: the footer is pinned at the window's foot, as wide as the header pill.

## Bottom sheet

<a id="part-sheet"></a>

A modal sheet from the bottom: grab handle, title and ×, then content (usually rows). ConfirmSheet is the delete / overpay confirm built on it. Its looks (BottomSheet look): filter, the default; the tall ones cat (a fixed height), fit (sized to its content), confirm (fit, blocks 16 apart, a 16px ×), panel (scrolls, 16px in), stack (panel, blocks 12 apart: an item, a charge) and viewer (panel, a large window on a desktop: the photos).

Canvas board: **PartSheet** (page "Shared parts"). Classes: `.sheet`, `.sheet-backdrop`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/sheet.light.webp" width="300" alt="Bottom sheet, light"></td><td><img src="parts/sheet.dark.webp" width="300" alt="Bottom sheet, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Sheet | padding 10px 20px 24px · border-top-left-radius 28px |
| Title | font-size 18px |

### `BottomSheet`

[components/BottomSheet.tsx](../../apps/web/src/components/BottomSheet.tsx). 20 files: app, components (5), screens/activity, screens/categories (2), screens/expenses (3), screens/import, screens/members, screens/pay, screens/push (2), screens/search, screens/security (2).

| Prop | Type | |
| --- | --- | --- |
| `modal` | `Pick<ModalFocus<HTMLElement>, 'rootRef' \| 'onKeyDown'>` | From `useModal`: the dialog's ref and keys. |
| `look?` | `'filter' \| Tall` | `filter`: the sheets of the filter row and the date sheets. The rest are tall sheets: `cat` keeps a fixed height (the category sheet); `fit` is sized to its content (both versions of a conflict), `confirm` too with its blocks 16 apart and a smaller × (ConfirmSheet, overpay); `panel` scrolls, 16px in from the sides (the photos), `stack` too with its blocks 12 apart (an item, a charge); `viewer` is a panel that turns into a large window on a desktop (the photos). |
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

[components/ConfirmSheet.tsx](../../apps/web/src/components/ConfirmSheet.tsx). 11 files: screens/account, screens/balances (2), screens/expenses (2), screens/import, screens/members, screens/presets, screens/scan, screens/security, screens/settings.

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
| `tone?` | `'danger' \| 'primary'` | `danger` (default): the red button of a step that removes; `primary`: a step that goes on. |
| `ready?` | `boolean` | False keeps the red button off, for example until the group name is typed. |
| `busy?` | `boolean` | The caller's own save is running (its form owns the busy state). |
| `failed?` | `string` | Shown when `onYes` throws; the sheet stays open. Left out when the caller shows failures. |
| `onYes` | `() => void \| Promise<void>` |  |
| `onClose` | `() => void` |  |
| `returnRef?` | `RefObject<HTMLElement \| null>` |  |
| `portal?` | `boolean` | True when the sheet must leave the page for document.body (a sheet inside a form). |

## Sheet button row

<a id="part-sheet-actions"></a>

The buttons that end a sheet, card or short form: the main action first (accent, or the error fill for a delete), then the way out (Cancel, Back, Keep it) in secondary grey. With no click handler the main action is the form's submit button. `button-row--stack` puts the buttons one under the other at full width (Assign items tools); `button-row--fill` puts two side by side sharing the width (Refund and Delete at the foot of an expense).

Canvas board: **PartSheetActions** (page "Shared parts"). Classes: `.button-row`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/sheet-actions.light.webp" width="300" alt="Sheet button row, light"></td><td><img src="parts/sheet-actions.dark.webp" width="300" alt="Sheet button row, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Row | gap 8px |

### `SheetActions`

[components/SheetActions.tsx](../../apps/web/src/components/SheetActions.tsx). 6 files: screens/attachments, screens/expenses, screens/import, screens/members, screens/presets, screens/scan.

| Prop | Type | |
| --- | --- | --- |
| `primary` | `Action & { danger?: boolean }` |  |
| `secondary?` | `Action & { autoFocus?: boolean }` | Cancel, Back or Not now, after the main action. |

## Dropdown

<a id="part-dropdown"></a>

The app's own list for a choice (Paid by, Period, Day of month, From / To, currency): a raised card under the row with a tick on the chosen option, instead of the browser's select. Preset ▾ uses the same panel. On an .input box (`dropdown-field`), the trigger keeps a quiet frame and room for the ▾ its screen draws (Settle up From / To).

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

[components/Card.tsx](../../apps/web/src/components/Card.tsx). 5 files: screens/create-group, screens/expenses, screens/import (3).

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

[components/ProgressBar.tsx](../../apps/web/src/components/ProgressBar.tsx). 6 files: screens/import (3), screens/scan (3).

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

| Spacing | Measured in the app |
| --- | --- |
| Code | font-size 26px · letter-spacing 2.6px |

### `CodeCard`

[components/CodeCard.tsx](../../apps/web/src/components/CodeCard.tsx). 3 files: screens/account, screens/create-group, screens/security.

| Prop | Type | |
| --- | --- | --- |
| `id` | `string` |  |
| `title` | `string` |  |
| `code?` | `string` | The code or the check digits, in large mono type; never translated. |
| `qr?` | `{ link: string; label: string }` | A link to show as a QR code above the code, and the picture's accessible name. |
| `children?` | `ReactNode` | Shown under the code: how long it lasts, its rows. |

## Round tick

<a id="part-tick"></a>

A 22px ring that fills with the accent and a check when on: the tick of an item row on Assign items and of an item or the one person in a charge sheet (ScanItemsChargeSome). The row, or an unseen input just before it, takes the tap; an input's keyboard focus rings the tick.

Canvas board: **ScanItemsAssign** (page "Shared parts"). Classes: `.tick`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/tick.light.webp" width="300" alt="Round tick, light"></td><td><img src="parts/tick.dark.webp" width="300" alt="Round tick, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Tick | width 22px · height 22px · border-width 1px |

### `Tick`

[components/Tick.tsx](../../apps/web/src/components/Tick.tsx). 2 files: screens/expenses (2).

| Prop | Type | |
| --- | --- | --- |
| `on` | `boolean` |  |

## Read line

<a id="part-read-line"></a>

A line the reader read, outlined over the receipt's picture: the receipt pane beside the scanned items (states hover, open = the open item's place filled, place = its other places dashed) and the receipt viewer. Pass svgButton(...) to make it open its item.

Canvas board: **ScanItemsDesk** (page "Shared parts"). Classes: `.read-line`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/read-line.light.webp" width="300" alt="Read line, light"></td><td><img src="parts/read-line.dark.webp" width="300" alt="Read line, dark"></td></tr></table>

### `ReadLine`

[components/ReadLine.tsx](../../apps/web/src/components/ReadLine.tsx). 2 files: screens/receipt-pictures, screens/scan.

## Panel

<a id="part-panel"></a>

A framed surface box of content that is not rows, its heading inside: Assign items' totals and charges, the compare view's readings, totals panel and totals choice. look="tight" gives even padding; plain drops the fill; as = div | section | fieldset. A list of rows is a Card.

Canvas board: **ScanItemsAssign** (page "Shared parts"). Classes: `.panel`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/panel.light.webp" width="300" alt="Panel, light"></td><td><img src="parts/panel.dark.webp" width="300" alt="Panel, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Panel | padding 12px 16px · border-radius 20px · border-width 1px |
| Tight | padding 12px |

### `Panel`

[components/Panel.tsx](../../apps/web/src/components/Panel.tsx). 5 files: components, screens/members, screens/receipt-assign, screens/scan (2).

## Whole-row link

<a id="part-reach-row"></a>

A whole-row link or entry in a list (a payment, a shared expense, an Activity entry, a balance, an expense): its shape reaches 8px past the text on both sides, so a hover, press or picked tint keeps the text off its edge; --row-reach tells a card's edge tint how far it already reaches. Layout (grid or flex, height, block padding) is the row's own.

Canvas board: **Main** (page "Shared parts"). Classes: `.reach-row`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/reach-row.light.webp" width="300" alt="Whole-row link, light"></td><td><img src="parts/reach-row.dark.webp" width="300" alt="Whole-row link, dark"></td></tr></table>

No component yet: screens write the classes above by hand.

**Variants** (part of the design):

- `styles/split-card.css` `.reach-row`: In a card the row's press tint reaches the card's edges and takes its corners where the row meets them.

## Page with a foot note

<a id="part-foot-page"></a>

A screen that fills the window with a quiet mono note at its foot under a dashed line (Open a group link…, Switching only changes this device). On a short screen the note follows the content 32px under it; wide starts the note at the left (desktop landing).

Canvas board: **Landing** (page "Shared parts"). Classes: `.foot-page`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/foot-page.light.webp" width="300" alt="Page with a foot note, light"></td><td><img src="parts/foot-page.dark.webp" width="300" alt="Page with a foot note, dark"></td></tr></table>

### `FootPage`

[components/FootPage.tsx](../../apps/web/src/components/FootPage.tsx). 2 files: screens/landing, screens/who-are-you.

| Prop | Type | |
| --- | --- | --- |
| `labelledBy?` | `string` | The screen's heading id: the page is then a section named by it. |
| `note` | `ReactNode` | The quiet note at the foot of the window, under a dashed line ("Open a group link…"). |
| `wide?` | `boolean` | `wide`: a desktop page, whose note starts at the left and follows the content's own gap. |
| `className?` | `string` |  |
| `children` | `ReactNode` |  |

**Variants** (part of the design):

- `styles/landing.css` `.foot-page`: Desktop landing: the note under the 760px column of groups, or 56px under the first visit's columns.

## Sheet pill buttons

<a id="part-pill-actions"></a>

The 50px pill buttons that end a filter or edit sheet: the way out (Clear, Remove, Delete, Keep it) outlined at its own width, red when it removes, then the main action filling the row (accent, or the error fill for a delete). Without a click handler the main action submits the form.

Canvas board: **CategoryBudget** (page "Shared parts"). Classes: `.pill-actions`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/pill-actions.light.webp" width="300" alt="Sheet pill buttons, light"></td><td><img src="parts/pill-actions.dark.webp" width="300" alt="Sheet pill buttons, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Button | height 50px · border-radius 999px |

### `PillActions`

[components/PillActions.tsx](../../apps/web/src/components/PillActions.tsx). 3 files: components, screens/categories, screens/search.

| Prop | Type | |
| --- | --- | --- |
| `main` | `PillAction` | The main action, filling the rest of the row. |
| `way?` | `PillAction \| null` | The way out or a second step, at its own width before the main action (Clear, Remove, Keep it). |

## Check mark

<a id="part-check-mark"></a>

The mark before a check's result or a warning: ✓ passed, ✗ failed (red), ⚠ a warning that stops nothing (amber notices, Readers differ, Totals differ, an open totals mark), • nothing to check. aria-hidden, in its line's colour; the line says the state in words. Given the text as children it lays out the line so wrapped lines start under the text, not under the mark.

Canvas board: **BillCheck** (page "Shared parts"). Classes: `.check-mark`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/check-mark.light.webp" width="300" alt="Check mark, light"></td><td><img src="parts/check-mark.dark.webp" width="300" alt="Check mark, dark"></td></tr></table>

### `CheckMark`

[components/CheckMark.tsx](../../apps/web/src/components/CheckMark.tsx). 4 files: screens/expenses, screens/import, screens/scan (2).

| Prop | Type | |
| --- | --- | --- |
| `state` | `CheckState` |  |
| `children?` | `ReactNode` |  |

## Detail list

<a id="part-detail-list"></a>

The read-only fields of an item (Expense detail, a deleted item, Activity's change card): label on the left, value on the right in mono, divided by a line. A category value leads with its tile (chip size) and a value that names members (Paid by, From, To) with their avatars (mini, overlapping), as the form's rows show them.

Canvas board: **ExpenseDetail** (page "Shared parts"). Classes: `.detail-list`, `.detail-value`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/detail-list.light.webp" width="300" alt="Detail list, light"></td><td><img src="parts/detail-list.dark.webp" width="300" alt="Detail list, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Field | padding 12px 0px · gap 12px |

### `DetailField`

[components/DetailField.tsx](../../apps/web/src/components/DetailField.tsx). 2 files: screens/activity, screens/expenses.

| Prop | Type | |
| --- | --- | --- |
| `label` | `ReactNode` |  |
| `lead?` | `FieldLead \| undefined` |  |
| `children?` | `ReactNode` |  |

## Chat bubble

<a id="part-chat-bubble"></a>

One message of a conversation: the comments on an expense. Someone else's sits on the left in white with their avatar at its foot, and names them before the time; mine sits on the right in the accent tint, with no name and its trash beside it. The conversation is a `plain-list`.

Canvas board: **ExpenseDetailComments** (page "Shared parts"). Classes: `.chat-bubble`.

<table><tr><th>Light</th><th>Dark</th></tr>
<tr><td><img src="parts/chat-bubble.light.webp" width="300" alt="Chat bubble, light"></td><td><img src="parts/chat-bubble.dark.webp" width="300" alt="Chat bubble, dark"></td></tr></table>

| Spacing | Measured in the app |
| --- | --- |
| Bubble | padding 10px 14px · border-radius 20px · max-width 78% |

### `ChatBubble`

[components/ChatBubble.tsx](../../apps/web/src/components/ChatBubble.tsx). 1 files: screens/expenses.

| Prop | Type | |
| --- | --- | --- |
| `mine` | `boolean` | Mine sits on the right in the accent tint; anyone else's on the left in white. |
| `beside?` | `ReactNode` | Beside the bubble, at its foot: the writer's avatar, or what I can do with my own. |
| `meta` | `ReactNode` | The small line under the text: who and when. |
| `children` | `ReactNode` |  |
