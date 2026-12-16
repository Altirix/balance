import type { ReactNode } from 'react';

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

/** Balances: a balance scale. */
export function ScalesIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M12 4v16M8 20h8M5 7h14" />
      <path d="M5 7l-3 7a3 3 0 0 0 6 0L5 7zM19 7l-3 7a3 3 0 0 0 6 0l-3-7z" />
    </Icon>
  );
}

/** Expenses: a receipt. */
export function ReceiptIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3z" />
      <path d="M9 8h6M9 12h6" />
    </Icon>
  );
}

/** Activity: a clock with a turn-back arrow. */
export function ActivityIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5M12 7v5l3 2" />
    </Icon>
  );
}

/** Summaries: bars of a chart. */
export function ChartIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M4 20h16M7 20v-7M12 20V5M17 20v-10" />
    </Icon>
  );
}

/** More: three dots. */
export function MoreIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M5 12h.01M12 12h.01M19 12h.01" />
    </Icon>
  );
}

/** Copy: two overlapping sheets. */
export function CopyIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <rect x="9" y="9" width="11" height="11" rx="2.5" />
      <path d="M5 15V6.5A2.5 2.5 0 0 1 7.5 4H15" />
    </Icon>
  );
}

/** Back: a chevron pointing to the start. */
export function ChevronLeftIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="m15 6-6 6 6 6" />
    </Icon>
  );
}

/** Opens a menu or sheet: a small chevron pointing down (the filter row's Category, Paid by). */
export function ChevronDownIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M6 9l6 6 6-6" />
    </Icon>
  );
}

/** An open row: a small chevron pointing up (Activity change panel). */
export function ChevronUpIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M6 15l6-6 6 6" />
    </Icon>
  );
}

/** Undo: an arrow that turns back. */
export function UndoIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />
    </Icon>
  );
}

/** The group budget: a wallet (Lucide "wallet", ISC). */
export function WalletIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1" />
      <path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4" />
    </Icon>
  );
}

/** Row link: a chevron pointing to the end. */
export function ChevronRightIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="m9 6 6 6-6 6" />
    </Icon>
  );
}

/** Close: a cross. */
export function CloseIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M6 6l12 12M18 6 6 18" />
    </Icon>
  );
}

/** Info notice: a circle with an i. */
export function InfoIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6M12 7.5h.01" />
    </Icon>
  );
}

/** Warning notice: a triangle with an exclamation mark. */
export function WarningIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M12 4 2.5 20h19z" />
      <path d="M12 10v4.5M12 17.5h.01" />
    </Icon>
  );
}

/** Error notice: a circle with an exclamation mark. */
export function AlertCircleIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5V13M12 16.5h.01" />
    </Icon>
  );
}

/** Members: two people. */
export function UsersIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M16 3.5a4 4 0 0 1 0 7.5M22 21a7 7 0 0 0-4-6.3" />
    </Icon>
  );
}

/** Categories: a tag. */
export function TagIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M3 12V3h9l9 9-9 9zM7.5 7.5h.01" />
    </Icon>
  );
}

/** Presets: a bookmark. */
export function BookmarkIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M6 3h12v18l-6-4-6 4z" />
    </Icon>
  );
}

/** Recurring: two arrows in a loop. */
export function RepeatIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M17 2l3 3-3 3M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3M20 13v2a4 4 0 0 1-4 4H4" />
    </Icon>
  );
}

/** Pause: two bars. */
export function PauseIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M8 5v14M16 5v14" />
    </Icon>
  );
}

/** Export: an arrow out of a tray. */
export function DownloadIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M12 3v12M7 10l5 5 5-5M4 21h16" />
    </Icon>
  );
}

/** A spreadsheet file: a table (Lucide "sheet", ISC). */
export function TableIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M3 9h18M3 15h18M9 9v12M15 9v12" />
    </Icon>
  );
}

/** Show a code: a QR code (Lucide "qr-code", ISC). */
export function QrCodeIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <rect x="3" y="3" width="5" height="5" rx="1" />
      <rect x="16" y="3" width="5" height="5" rx="1" />
      <rect x="3" y="16" width="5" height="5" rx="1" />
      <path d="M21 16h-3a2 2 0 0 0-2 2v3M21 21v.01M12 7v3a2 2 0 0 1-2 2H7M3 12h.01M12 3h.01M12 16v.01M16 12h1M21 12v.01M12 21v-1" />
    </Icon>
  );
}

/** Scan a code: a camera (Lucide "camera", ISC). */
export function CameraIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z" />
      <circle cx="12" cy="13" r="3" />
    </Icon>
  );
}

/** A computer (Lucide "laptop", ISC). */
export function LaptopIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16" />
    </Icon>
  );
}

/** A period of days (Lucide "calendar", ISC). */
export function CalendarIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </Icon>
  );
}

/** Print (Lucide "printer", ISC). */
export function PrinterIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M6 9V2h12v7" />
      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <rect x="6" y="14" width="12" height="8" />
    </Icon>
  );
}

/** A file (Lucide "file", ISC). */
export function FileIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z" />
      <path d="M14 2v5h6" />
    </Icon>
  );
}

/** Restore: an arrow turning back round (Lucide "rotate-ccw", ISC). */
export function RestoreIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
    </Icon>
  );
}

/** Import: an arrow into a tray. */
export function UploadIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M12 21V9M7 14l5-5 5 5M4 3h16" />
    </Icon>
  );
}

/** Settings and privacy: a shield. */
export function ShieldIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" />
    </Icon>
  );
}

/** Link: two chain links (Share group link, the invite card). */
export function LinkIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" />
      <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
    </Icon>
  );
}

/** Check: a single tick (mark a transfer as received). */
export function CheckIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M5 12l5 5L20 7" />
    </Icon>
  );
}

/** Plus: Add expense. */
export function PlusIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M12 5v14M5 12h14" />
    </Icon>
  );
}

/** Tick: the mark of "Nothing to settle" (board Settled). */
export function TickIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </Icon>
  );
}

/** Moon: the theme toggle in light theme (boards Landing, Desktop). */
export function MoonIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />
    </Icon>
  );
}

/** Sun: the theme toggle in dark theme (boards LandingDark, DesktopDark). */
export function SunIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M12 3v2M12 19v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M3 12h2M19 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" />
    </Icon>
  );
}

/** Search: a magnifier (the name search on "Who are you?"). */
export function SearchIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4" />
    </Icon>
  );
}

/** Sliders: the Filters button in the search field (board Expenses). */
export function SlidersIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </Icon>
  );
}

/** Spark: the "Filter instead?" card (board SearchB). */
export function SparkIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6" />
    </Icon>
  );
}

/** A small cross: the × of a search chip (boards ExpensesSearchMistakes, ExpensesNoResults). */
export function ChipCloseIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M9 9l6 6M15 9l-6 6" />
    </Icon>
  );
}

/** Account (D52): a key. */
export function KeyIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z" />
      <circle cx="16.5" cy="7.5" r=".5" fill="currentColor" />
    </Icon>
  );
}

/** Pencil (Lucide `pencil`): Edit on your own category's page (board CategoryDetailYours). */
export function PencilIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
      <path d="m15 5 4 4" />
    </Icon>
  );
}

/** Scan (Lucide `scan-line`): the Scan pill of New expense (board AddExpense). */
export function ScanIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M3 7V5a2 2 0 0 1 2-2h2" />
      <path d="M17 3h2a2 2 0 0 1 2 2v2" />
      <path d="M21 17v2a2 2 0 0 1-2 2h-2" />
      <path d="M7 21H5a2 2 0 0 1-2-2v-2" />
      <path d="M7 12h10" />
    </Icon>
  );
}

/** Trash (Lucide `trash-2`): delete actions. */
export function TrashIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M10 11v6" />
      <path d="M14 11v6" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M3 6h18" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </Icon>
  );
}

/** Archive a member: a box with a lid. */
export function ArchiveIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <rect width="20" height="5" x="2" y="3" rx="1" />
      <path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8" />
      <path d="M10 12h4" />
    </Icon>
  );
}

/** Flip a rate: two arrows, left and right. */
export function SwapIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M8 3 4 7l4 4M4 7h16M16 21l4-4-4-4M20 17H4" />
    </Icon>
  );
}

/** A phone: this device, or show or scan a code on another device. */
export function PhoneIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <rect x="5" y="2" width="14" height="20" rx="2" />
      <path d="M12 18h.01" />
    </Icon>
  );
}

/** Group currency: a banknote. */
export function BanknoteIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <rect x="2" y="6" width="20" height="12" rx="2" />
      <circle cx="12" cy="12" r="2" />
      <path d="M6 12h.01M18 12h.01" />
    </Icon>
  );
}

/** A padlock: a member locked to an account, or the group PIN. */
export function LockIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <rect x="3" y="11" width="18" height="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </Icon>
  );
}

/** A door with an arrow out: sign out, or leave the group on this device. */
export function SignOutIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="m16 17 5-5-5-5M21 12H9M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
    </Icon>
  );
}
