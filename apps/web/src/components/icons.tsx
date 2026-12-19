import { createElement, type ReactNode } from 'react';

/**
 * Small line icons on a 24px grid. Hand-written paths, drawn with the text colour, so they need
 * no icon font, no image file and no inline style (strict CSP). Always decorative: the visible
 * label or an accessible name sits beside them.
 */
export function Icon({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <svg
      className={className ?? 'icon'}
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export interface IconProps {
  className?: string;
}

type Shape = string | readonly ['circle' | 'rect', Readonly<Record<string, string>>];

/** An icon component from its shapes: a string is a path's `d`. */
function lineIcon(...shapes: Shape[]) {
  return function LineIcon({ className }: IconProps) {
    return (
      <Icon className={className}>
        {shapes.map((shape) =>
          typeof shape === 'string'
            ? createElement('path', { key: shape, d: shape })
            : createElement(shape[0], { key: Object.values(shape[1]).join(), ...shape[1] }),
        )}
      </Icon>
    );
  };
}

/** Balances: a balance scale. */
export const ScalesIcon = lineIcon(
  'M12 4v16M8 20h8M5 7h14',
  'M5 7l-3 7a3 3 0 0 0 6 0L5 7zM19 7l-3 7a3 3 0 0 0 6 0l-3-7z',
);

/** Expenses: a receipt. */
export const ReceiptIcon = lineIcon('M6 3h12v18l-3-2-3 2-3-2-3 2V3z', 'M9 8h6M9 12h6');

/** Activity: a clock with a turn-back arrow. */
export const ActivityIcon = lineIcon('M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5M12 7v5l3 2');

/** Summaries: bars of a chart. */
export const ChartIcon = lineIcon('M4 20h16M7 20v-7M12 20V5M17 20v-10');

/** More: three dots. */
export const MoreIcon = lineIcon('M5 12h.01M12 12h.01M19 12h.01');

/** Copy: two overlapping sheets. */
export const CopyIcon = lineIcon(
  ['rect', { x: '9', y: '9', width: '11', height: '11', rx: '2.5' }],
  'M5 15V6.5A2.5 2.5 0 0 1 7.5 4H15',
);

/** Back: a chevron pointing to the start. */
export const ChevronLeftIcon = lineIcon('m15 6-6 6 6 6');

/** Opens a menu or sheet: a small chevron pointing down (the filter row's Category, Paid by). */
export const ChevronDownIcon = lineIcon('M6 9l6 6 6-6');

/** An open row: a small chevron pointing up (Activity change panel). */
export const ChevronUpIcon = lineIcon('M6 15l6-6 6 6');

/** Undo: an arrow that turns back. */
export const UndoIcon = lineIcon('M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3');

/** The group budget: a wallet (Lucide "wallet", ISC). */
export const WalletIcon = lineIcon(
  'M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1',
  'M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4',
);

/** Row link: a chevron pointing to the end. */
export const ChevronRightIcon = lineIcon('m9 6 6 6-6 6');

/** Close: a cross. */
export const CloseIcon = lineIcon('M6 6l12 12M18 6 6 18');

/** Info notice: a circle with an i. */
export const InfoIcon = lineIcon(['circle', { cx: '12', cy: '12', r: '9' }], 'M12 11v6M12 7.5h.01');

/** Warning notice: a triangle with an exclamation mark. */
export const WarningIcon = lineIcon('M12 4 2.5 20h19z', 'M12 10v4.5M12 17.5h.01');

/** Error notice: a circle with an exclamation mark. */
export const AlertCircleIcon = lineIcon(
  ['circle', { cx: '12', cy: '12', r: '9' }],
  'M12 7.5V13M12 16.5h.01',
);

/** Members: two people. */
export const UsersIcon = lineIcon(
  'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M16 3.5a4 4 0 0 1 0 7.5M22 21a7 7 0 0 0-4-6.3',
);

/** Categories: a tag. */
export const TagIcon = lineIcon('M3 12V3h9l9 9-9 9zM7.5 7.5h.01');

/** Presets: a bookmark. */
export const BookmarkIcon = lineIcon('M6 3h12v18l-6-4-6 4z');

/** Recurring: two arrows in a loop. */
export const RepeatIcon = lineIcon(
  'M17 2l3 3-3 3M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3M20 13v2a4 4 0 0 1-4 4H4',
);

/** Pause: two bars. */
export const PauseIcon = lineIcon('M8 5v14M16 5v14');

/** Export: an arrow out of a tray. */
export const DownloadIcon = lineIcon('M12 3v12M7 10l5 5 5-5M4 21h16');

/** A spreadsheet file: a table (Lucide "sheet", ISC). */
export const TableIcon = lineIcon(
  ['rect', { x: '3', y: '3', width: '18', height: '18', rx: '2' }],
  'M3 9h18M3 15h18M9 9v12M15 9v12',
);

/** A period of days (Lucide "calendar", ISC). */
export const CalendarIcon = lineIcon(
  ['rect', { x: '3', y: '4', width: '18', height: '18', rx: '2' }],
  'M16 2v4M8 2v4M3 10h18',
);

/** Print (Lucide "printer", ISC). */
export const PrinterIcon = lineIcon(
  'M6 9V2h12v7',
  'M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2',
  ['rect', { x: '6', y: '14', width: '12', height: '8' }],
);

/** A file (Lucide "file", ISC). */
export const FileIcon = lineIcon(
  'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z',
  'M14 2v5h6',
);

/** Restore: an arrow turning back round (Lucide "rotate-ccw", ISC). */
export const RestoreIcon = lineIcon(
  'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8',
  'M3 3v5h5',
);

/** Import: an arrow into a tray. */
export const UploadIcon = lineIcon('M12 21V9M7 14l5-5 5 5M4 3h16');

/** Single sign-on: a shield (the provider row and button on the account screen). */
export const ShieldIcon = lineIcon('M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z');

/** Link: two chain links (Share group link, the invite card). */
export const LinkIcon = lineIcon(
  'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7',
  'M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
);

/** Check: a single tick (mark a transfer as received). */
export const CheckIcon = lineIcon('M5 12l5 5L20 7');

/** Plus: Add expense. */
export const PlusIcon = lineIcon('M12 5v14M5 12h14');

/** Tick: the mark of "Nothing to settle" (board Settled). */
export const TickIcon = lineIcon('M5 12.5l4.5 4.5L19 7.5');

/** Moon: the theme toggle in light theme (boards Landing, Desktop). */
export const MoonIcon = lineIcon('M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z');

/** Sun: the theme toggle in dark theme (boards LandingDark, DesktopDark). */
export const SunIcon = lineIcon(
  'M12 3v2M12 19v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M3 12h2M19 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
);

/** Search: a magnifier (the name search on "Who are you?"). */
export const SearchIcon = lineIcon('M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4');

/** Sliders: the Filters button in the search field (board Expenses). */
export const SlidersIcon = lineIcon(
  'M4 7h10M18 7h2M4 17h4M12 17h8',
  ['circle', { cx: '16', cy: '7', r: '2' }],
  ['circle', { cx: '10', cy: '17', r: '2' }],
);

/** Spark: the "Filter instead?" card (board SearchB). */
export const SparkIcon = lineIcon(
  'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6',
);

/** A small cross: the × of a search chip (boards ExpensesSearchMistakes, ExpensesNoResults). */
export const ChipCloseIcon = lineIcon('M9 9l6 6M15 9l-6 6');

/** Account (D52): a key. */
export const KeyIcon = lineIcon(
  'M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z',
  ['circle', { cx: '16.5', cy: '7.5', r: '.5', fill: 'currentColor' }],
);

/** Pencil (Lucide `pencil`): Edit on your own category's page (board CategoryDetailYours). */
export const PencilIcon = lineIcon(
  'M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z',
  'm15 5 4 4',
);

/** Camera (Lucide `camera`, ISC): Take a photo on the scan screen (board ScanReceipt). */
export const CameraIcon = lineIcon(
  'M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z',
  ['circle', { cx: '12', cy: '13', r: '3' }],
);

/** Scan (Lucide `scan-line`): the Scan pill of New expense (board AddExpense). */
export const ScanIcon = lineIcon(
  'M3 7V5a2 2 0 0 1 2-2h2',
  'M17 3h2a2 2 0 0 1 2 2v2',
  'M21 17v2a2 2 0 0 1-2 2h-2',
  'M7 21H5a2 2 0 0 1-2-2v-2',
  'M7 12h10',
);

/** Trash (Lucide `trash-2`): delete actions. */
export const TrashIcon = lineIcon(
  'M10 11v6',
  'M14 11v6',
  'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6',
  'M3 6h18',
  'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2',
);

/** Archive a member: a box with a lid. */
export const ArchiveIcon = lineIcon(
  ['rect', { width: '20', height: '5', x: '2', y: '3', rx: '1' }],
  'M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8',
  'M10 12h4',
);

/** Flip a rate: two arrows, left and right. */
export const SwapIcon = lineIcon('M8 3 4 7l4 4M4 7h16M16 21l4-4-4-4M20 17H4');

/** A phone: this device, or show or scan a code on another device. */
export const PhoneIcon = lineIcon(
  ['rect', { x: '5', y: '2', width: '14', height: '20', rx: '2' }],
  'M12 18h.01',
);

/** Group currency: a banknote. */
export const BanknoteIcon = lineIcon(
  ['rect', { x: '2', y: '6', width: '20', height: '12', rx: '2' }],
  ['circle', { cx: '12', cy: '12', r: '2' }],
  'M6 12h.01M18 12h.01',
);

/** A padlock: a member locked to an account, or the group PIN. */
export const LockIcon = lineIcon(
  ['rect', { x: '3', y: '11', width: '18', height: '11', rx: '2' }],
  'M7 11V7a5 5 0 0 1 10 0v4',
);

/** A door with an arrow out: sign out, or leave the group on this device. */
export const SignOutIcon = lineIcon(
  'm16 17 5-5-5-5M21 12H9M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4',
);

/** Enlarge: four corners pointing out (open a picture full screen). */
export const ExpandIcon = lineIcon('M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7');
