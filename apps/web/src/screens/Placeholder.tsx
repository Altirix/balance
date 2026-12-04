import type { ReactNode } from 'react';
import { t } from '../i18n';

interface PlaceholderProps {
  title: string;
  children?: ReactNode;
}

/** Stand-in body for screens that later units build. Replace the route element, not the route. */
export function Placeholder({ title, children }: PlaceholderProps) {
  return (
    <section aria-labelledby="screen-title">
      <h1 id="screen-title">{title}</h1>
      <p className="screen__placeholder">{t.screens.placeholder}</p>
      {children}
    </section>
  );
}
