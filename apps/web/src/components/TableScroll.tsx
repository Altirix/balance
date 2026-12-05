import type { ReactNode } from 'react';
import { t } from '../i18n';
import '../styles/table-scroll.css';

interface TableScrollProps {
  /** Accessible name of the scrolling region: say what the table is. */
  label: string;
  children: ReactNode;
}

/**
 * Box around a wide table. The table keeps its natural width and the box scrolls sideways, so
 * a narrow screen never squeezes cells to one character per line. The box takes focus, so a
 * keyboard can scroll it.
 */
export function TableScroll({ label, children }: TableScrollProps) {
  return (
    <div
      className="table-scroll"
      role="region"
      aria-label={t.summary.tableScroll(label)}
      tabIndex={0}
    >
      {children}
    </div>
  );
}
