import type { ReactNode } from 'react';
import '../styles/greeting-hero.css';

interface GreetingHeroProps {
  /** The mono caps line on top: people, currency, since when. */
  meta: string;
  /** "Hi, ", before the name. */
  greeting: string;
  /** The member's name, in the accent. */
  name: string;
  /** The amount under the greeting, an `AmountHero`. */
  children: ReactNode;
}

/**
 * The head of the group home (boards Main, Settled, NewGroup): the meta line, "Hi, <name>" as the
 * screen's h1, then where I stand.
 */
export function GreetingHero({ meta, greeting, name, children }: GreetingHeroProps) {
  return (
    <div className="greeting-hero">
      <p className="greeting-hero__meta">{meta}</p>
      <h1 id="screen-title" className="greeting-hero__title">
        {greeting}
        <em>{name}</em>
      </h1>
      {children}
    </div>
  );
}
