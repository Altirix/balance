import type { ComponentType, ReactNode } from 'react';
import { CopyIcon } from './icons';
import '../styles/icon-card.css';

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
      className="icon-card"
      aria-labelledby={id}
      role={status === true ? 'status' : undefined}
    >
      <span className="icon-card__icon" aria-hidden="true">
        <Icon />
      </span>
      <div className="icon-card__body">
        <p id={id} className="icon-card__title">
          {title}
        </p>
        <p className="icon-card__text">{text}</p>
        {children}
        {note === undefined ? null : (
          <p role="status" className="icon-card__note">
            {note}
          </p>
        )}
      </div>
    </section>
  );
}

/** A long value (the group link) as one round pill button that copies it; the end is cut with "…". */
export function CopyPill(props: { text: string; label: string; onClick: () => void }) {
  return (
    <button type="button" className="copy-pill" aria-label={props.label} onClick={props.onClick}>
      <span className="copy-pill__text">{props.text}</span>
      <span className="copy-pill__icon" aria-hidden="true">
        <CopyIcon />
      </span>
    </button>
  );
}
