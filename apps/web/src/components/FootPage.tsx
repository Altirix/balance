import type { ReactNode } from 'react';
import '../styles/foot-page.css';

interface FootPageProps {
  /** The screen's heading id: the page is then a section named by it. */
  labelledBy?: string;
  /** The quiet note at the foot of the window, under a dashed line ("Open a group link…"). */
  note: ReactNode;
  /** `wide`: a desktop page, whose note starts at the left and follows the content's own gap. */
  wide?: boolean;
  className?: string;
  children: ReactNode;
}

/**
 * A screen that fills the window so its note sits at the bottom, as the boards draw it (boards
 * Landing, LandingReturning, Join, JoinFromSettings). On a short screen the note follows the
 * content with room between them.
 */
export function FootPage({ labelledBy, note, wide, className, children }: FootPageProps) {
  const name = ['foot-page', wide === true ? 'foot-page--wide' : '', className ?? '']
    .filter(Boolean)
    .join(' ');
  const body = (
    <>
      {children}
      <p className="text-meta foot-page__note">{note}</p>
    </>
  );
  return labelledBy === undefined ? (
    <div className={name}>{body}</div>
  ) : (
    <section aria-labelledby={labelledBy} className={name}>
      {body}
    </section>
  );
}
