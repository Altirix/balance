import type { ReactNode } from 'react';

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
 * screen's h1 (34px, so the accent name reads at the large-text 3:1), then where I stand.
 */
export function GreetingHero({ meta, greeting, name, children }: GreetingHeroProps) {
  return (
    <div className="pt-1 [&_.amount-hero-text]:mt-3">
      <p className="m-0 mb-3 font-mono text-xs tracking-caps text-text-muted uppercase">{meta}</p>
      <h1 id="screen-title" className="m-0 text-2xl wrap-break-word">
        {greeting}
        <em className="text-primary not-italic">{name}</em>
      </h1>
      {children}
    </div>
  );
}
