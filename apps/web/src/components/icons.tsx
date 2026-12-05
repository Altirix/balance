import type { ReactNode } from 'react';

/**
 * Small line icons on a 24px grid. Hand-written paths, drawn with the text colour, so they need
 * no icon font, no image file and no inline style (strict CSP). Always decorative: the visible
 * label or an accessible name sits beside them.
 */
function Icon({ className, children }: { className?: string; children: ReactNode }) {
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

interface IconProps {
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

/** Add: a plus sign. */
export function PlusIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M12 5v14M5 12h14" />
    </Icon>
  );
}
