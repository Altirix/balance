import type { ReactNode } from 'react';
import '../styles/greeting-hero.css';

interface GreetingHeroProps {
  /** The mono caps line on top (people, currency, since when); null for none. */
  meta: string | null;
  /** The screen's h1; an `<em>` in it shows in the accent ("Hi, <em>Ana</em>"). */
  title: ReactNode;
  /** What follows the title: an `AmountHero`, or a `GreetingHint`. */
  children?: ReactNode;
}

/**
 * The head of a page (boards Main, Settled, NewGroup, Join): the meta line, a large title as the
 * screen's h1, then what the page is about (where I stand, a hint).
 */
export function GreetingHero({ meta, title, children }: GreetingHeroProps) {
  return (
    <div className="greeting-hero">
      {meta === null ? null : <p className="text-meta text-caps greeting-hero__meta">{meta}</p>}
      <h1 id="screen-title" className="greeting-hero__title">
        {title}
      </h1>
      {children}
    </div>
  );
}

/** A muted line under a page's title (Who are you). */
export function GreetingHint({ children }: { children: ReactNode }) {
  return <p className="greeting-hero__hint">{children}</p>;
}
