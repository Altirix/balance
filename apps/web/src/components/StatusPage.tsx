import type { ReactNode } from 'react';

interface StatusPageProps {
  /** A line icon from components/icons on a grey tile, or a short code such as "404". */
  mark: { icon: ReactNode } | { code: string };
  title: string;
  /** One line under the title: what happened. */
  text: ReactNode;
  /** The way on: one full-width primary button. */
  action: ReactNode;
  titleId?: string;
}

/**
 * A page that stands for an event, not for content (boards GroupDeleted, NotFound): a mark, the
 * page heading, one line and one full-width action. The header shows the Balance brand, as no
 * group or screen title applies. A page with nothing to list uses EmptyState instead.
 */
export function StatusPage({
  mark,
  title,
  text,
  action,
  titleId = 'screen-title',
}: StatusPageProps) {
  return (
    <section aria-labelledby={titleId} className="status-page">
      {'icon' in mark ? (
        <span className="status-page__tile" aria-hidden="true">
          {mark.icon}
        </span>
      ) : (
        <p className="status-page__code" aria-hidden="true">
          {mark.code}
        </p>
      )}
      <h1 id={titleId} className="status-page__title">
        {title}
      </h1>
      <div className="status-page__text">{text}</div>
      {action}
    </section>
  );
}
