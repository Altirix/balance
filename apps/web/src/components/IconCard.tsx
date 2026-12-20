import type { ComponentType, ReactNode } from 'react';
import { CopyIcon } from './icons';

interface IconCardProps {
  /** Id of the title, for the card's `aria-labelledby`. */
  id: string;
  Icon: ComponentType<{ className?: string }>;
  title: string;
  /** The muted line under the title. */
  text: ReactNode;
  /** The card is news to announce, such as "Nothing to settle". */
  status?: boolean;
  /** A muted status line at the end, empty (and no gap) until there is something to say. */
  note?: string;
  children?: ReactNode;
}

/**
 * A surface card with a round accent icon, a title and a muted line (boards Settled, NewGroup):
 * nothing to settle, invite the others.
 */
export function IconCard({ id, Icon, title, text, status, note, children }: IconCardProps) {
  return (
    <section
      className="flex items-start gap-3 rounded-card border border-border bg-surface px-4 py-[14px]"
      aria-labelledby={id}
      role={status === true ? 'status' : undefined}
    >
      <span
        className="grid size-tile flex-none place-items-center rounded-pill bg-accent-soft text-accent-strong"
        aria-hidden="true"
      >
        <Icon className="size-icon-sm" />
      </span>
      <div className="min-w-0 flex-1">
        <p id={id} className="m-0 font-semibold">
          {title}
        </p>
        <p className="m-0 mt-0.5 text-sm text-text-muted">{text}</p>
        {children}
        {note === undefined ? null : (
          <p role="status" className="m-0 mt-2 text-xs text-text-muted empty:mt-0">
            {note}
          </p>
        )}
      </div>
    </section>
  );
}

/** A long value (the group link) as one pill button that copies it; the end is cut with "…". */
export function CopyPill(props: { text: string; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className="mt-3 flex min-h-touch w-full items-center gap-2 rounded-pill border border-border bg-bg py-0 pr-2 pl-4 text-left [font:inherit]"
      aria-label={props.label}
      onClick={props.onClick}
    >
      <span className="min-w-0 flex-1 truncate font-mono text-xs">{props.text}</span>
      <span
        className="grid size-tile-sm flex-none place-items-center text-accent-text"
        aria-hidden="true"
      >
        <CopyIcon className="size-icon-sm stroke-[1.9]" />
      </span>
    </button>
  );
}
